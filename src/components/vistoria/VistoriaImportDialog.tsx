import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatShortDate } from "@/lib/date-utils";
import { readVistoriaWorkbook, type VistoriaImport } from "@/lib/vistoria-import";
import {
  VISTORIA_CITIES,
  isVistoriaCity,
  vistoriaCityLabel,
  type VistoriaCity,
} from "@/lib/vistoria-supervisores";
import { importVistorias, vistoriaError } from "@/services/vistoria-supervisores";

export function VistoriaImportDialog({
  initialCity,
  onClose,
  onSaved,
}: {
  initialCity: string;
  onClose: () => void;
  onSaved: (city: VistoriaCity, preview: VistoriaImport, changed: number) => void;
}) {
  const [manualCity, setManualCity] = useState<VistoriaCity | "">("");
  const [preview, setPreview] = useState<VistoriaImport>();
  const [error, setError] = useState("");
  const [work, setWork] = useState("");
  const busy = useRef(false);
  const detected = preview?.missingCity === 0 ? preview.fileCity : null;
  const city =
    detected || (!preview?.fileCity || preview.fileCity === manualCity ? manualCity : "");

  async function read(file: File) {
    if (busy.current) return;
    busy.current = true;
    setWork("Conferindo planilha…");
    setPreview(undefined);
    setManualCity("");
    setError("");
    try {
      const parsed = await readVistoriaWorkbook(file);
      setPreview(parsed);
      if (!parsed.fileCity && isVistoriaCity(initialCity)) setManualCity(initialCity);
    } catch (reason) {
      setError(vistoriaError(reason));
    } finally {
      busy.current = false;
      setWork("");
    }
  }

  async function save() {
    if (!city || !preview?.records.length || busy.current) return;
    busy.current = true;
    setWork("Salvando vistorias…");
    setError("");
    try {
      const changed = await importVistorias(city, preview.records);
      onSaved(city, preview, changed);
    } catch (reason) {
      setError(vistoriaError(reason));
    } finally {
      busy.current = false;
      setWork("");
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar vistorias</DialogTitle>
          <DialogDescription>
            Escolha o Excel bruto de O.S. ou o tratado. Se as vistorias trouxerem uma cidade, a
            prévia preenche esse campo para você.
          </DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          Arquivo XLSX
          <input
            className="block w-full rounded-lg border border-border p-2 text-sm"
            type="file"
            accept=".xlsx"
            disabled={!!work}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void read(file);
            }}
          />
        </label>
        {preview &&
          preview.records.length > 0 &&
          (detected ? (
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
              Cidade identificada: <strong>{vistoriaCityLabel(detected)}</strong>
            </div>
          ) : (
            <label className="grid gap-1 text-sm">
              Cidade da importação
              <select
                aria-label="Cidade da importação"
                className="h-9 rounded-lg border border-border bg-background px-3"
                value={manualCity}
                required
                disabled={!!work}
                onChange={(event) => {
                  const value = event.target.value;
                  setManualCity(isVistoriaCity(value) ? value : "");
                  setError("");
                }}
              >
                <option value="">Selecione a cidade</option>
                {(preview.fileCity ? [preview.fileCity] : VISTORIA_CITIES).map((value) => (
                  <option key={value} value={value}>
                    {vistoriaCityLabel(value)}
                  </option>
                ))}
              </select>
              <small className="text-muted-foreground">
                {preview.fileCity
                  ? "Algumas vistorias vieram sem cidade. Confirme a área informada nas demais."
                  : "O arquivo não informa a cidade. Selecione a área destas vistorias."}
              </small>
            </label>
          ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {work && (
          <p role="status" className="text-sm text-muted-foreground">
            {work}
          </p>
        )}
        {preview && (
          <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p className="font-semibold">
              {preview.records.length.toLocaleString("pt-BR")}{" "}
              {preview.records.length === 1 ? "vistoria pronta" : "vistorias prontas"} · Excel{" "}
              {preview.profile}
            </p>
            <p className="text-muted-foreground">
              {preview.total.toLocaleString("pt-BR")} linhas lidas ·{" "}
              {preview.duplicates.toLocaleString("pt-BR")} repetidas ·{" "}
              {preview.outsideCodes.toLocaleString("pt-BR")} fora dos códigos
            </p>
            {preview.days.length > 0 && (
              <p>
                {preview.days.length === 1
                  ? formatShortDate(preview.days[0]!)
                  : `${preview.days.length} dias, de ${formatShortDate(preview.days[0]!)} a ${formatShortDate(preview.days.at(-1)!)}`}
              </p>
            )}
            {preview.invalid > 0 && (
              <p role="alert" className="text-destructive">
                {preview.invalid} linhas com código elegível não têm data, contrato, instalador ou
                serviço válido e não serão importadas.
              </p>
            )}
            {preview.profile === "bruto" && (
              <p className="text-muted-foreground">
                Como na macro, o bruto conserva a primeira linha de cada contrato antes de filtrar
                os códigos.
              </p>
            )}
            {!preview.records.length && <p>Nenhuma vistoria para gravar neste arquivo.</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={!!work} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            disabled={!city || !preview?.records.length || !!work}
            onClick={() => void save()}
          >
            Confirmar importação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
