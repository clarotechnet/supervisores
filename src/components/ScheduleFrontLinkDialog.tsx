import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  RESERVED_SCHEDULE_FRONTS,
  scheduleCustomFrontIdentity,
  scheduleCustomLink,
  scheduleCustomTabUrl,
  scheduleTabFromUrl,
  type ScheduleCustomFront,
} from "@/lib/schedule-custom-front";
import { SCHEDULE_CITY_OPTIONS } from "@/lib/types";
import { linkScheduleCustomFront, type ScheduleCustomFrontSelection } from "@/services/schedules";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function ScheduleFrontLinkDialog({
  initialCity,
  initialSector,
  initialMonth,
  fronts,
  unavailable,
  onClose,
  onLinked,
}: {
  initialCity: string;
  initialSector: string;
  initialMonth: string;
  fronts: readonly ScheduleCustomFront[];
  unavailable: string;
  onClose: () => void;
  onLinked: (result: ScheduleCustomFrontSelection) => void;
}) {
  const initialFront = fronts.find((front) => front.sector === initialSector);
  const initialLink = scheduleCustomLink(initialFront, initialCity, initialMonth);
  const [sector, setSector] = useState(initialFront?.sector ?? "");
  const [label, setLabel] = useState("");
  const [city, setCity] = useState(initialCity || "natal");
  const [month, setMonth] = useState(initialMonth.slice(0, 7));
  const [sheetUrl, setSheetUrl] = useState(initialLink ? scheduleCustomTabUrl(initialLink) : "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const existingFront = fronts.find((front) => front.sector === sector);
  const existingLink = scheduleCustomLink(existingFront, city, month + "-01");

  function changeScope(nextSector: string, nextCity: string, nextMonth: string) {
    setSector(nextSector);
    setCity(nextCity);
    setMonth(nextMonth);
    setError("");
    const front = fronts.find((item) => item.sector === nextSector);
    const link = scheduleCustomLink(front, nextCity, nextMonth + "-01");
    setSheetUrl(link ? scheduleCustomTabUrl(link) : "");
  }

  async function save() {
    if (unavailable || saving) return;
    const identity = scheduleCustomFrontIdentity(existingFront?.label ?? label);
    if (!identity || RESERVED_SCHEDULE_FRONTS.has(identity.sector)) {
      setError("Informe um nome válido que não pertença às frentes padrão.");
      return;
    }
    if (!sector && fronts.some((front) => front.sector === identity.sector)) {
      setError("Essa frente já existe. Escolha-a na lista para vincular mais uma aba.");
      return;
    }
    const tab = scheduleTabFromUrl(sheetUrl);
    if (!tab) {
      setError(
        "Cole o link do Google Sheets depois de clicar na aba do mês. O link deve incluir o gid da aba.",
      );
      return;
    }
    if (
      existingLink &&
      (tab.sheet_id !== existingLink.sheet_id ||
        tab.spreadsheet_id !== existingLink.spreadsheet_id) &&
      !window.confirm(
        "Trocar a aba vinculada desta frente, cidade e mês? A escala só muda ao clicar em Atualizar via API.",
      )
    )
      return;
    setSaving(true);
    setError("");
    try {
      const result = await linkScheduleCustomFront({
        city,
        scheduleMonth: month + "-01",
        label: identity.label,
        sheetUrl: scheduleCustomTabUrl(tab),
        expectedUpdatedAt: existingLink?.updated_at ?? null,
      });
      onLinked(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível vincular a aba.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Cadastrar frente</DialogTitle>
          <DialogDescription>
            Cadastre uma frente ou escolha uma já cadastrada. Vincule a aba do Google Sheets à
            cidade e ao mês correspondentes.
          </DialogDescription>
        </DialogHeader>
        {unavailable ? (
          <p role="status" className="rounded-md border border-border p-3 text-sm">
            {unavailable}
          </p>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset disabled={saving} className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="schedule-custom-front">Frente</Label>
                <select
                  id="schedule-custom-front"
                  className={selectClass}
                  value={sector}
                  onChange={(e) => changeScope(e.target.value, city, month)}
                >
                  <option value="">Nova frente</option>
                  {fronts.map((front) => (
                    <option key={front.sector} value={front.sector}>
                      {front.label}
                    </option>
                  ))}
                </select>
              </div>
              {!sector && (
                <div className="grid gap-1.5">
                  <Label htmlFor="schedule-custom-label">Nome da frente</Label>
                  <Input
                    id="schedule-custom-label"
                    value={label}
                    placeholder="Ex.: Almoxarifado"
                    required
                    minLength={2}
                    maxLength={80}
                    onChange={(e) => {
                      setLabel(e.target.value);
                      setError("");
                    }}
                  />
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="schedule-custom-city">Cidade do vínculo</Label>
                  <select
                    id="schedule-custom-city"
                    className={selectClass}
                    value={city}
                    onChange={(e) => changeScope(sector, e.target.value, month)}
                  >
                    {SCHEDULE_CITY_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="schedule-custom-month">Mês do vínculo</Label>
                  <Input
                    id="schedule-custom-month"
                    type="month"
                    value={month}
                    min="2000-01"
                    max="2099-12"
                    required
                    onChange={(e) => changeScope(sector, city, e.target.value)}
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="schedule-custom-url">Link da aba do Google Sheets</Label>
                <Input
                  id="schedule-custom-url"
                  type="url"
                  value={sheetUrl}
                  required
                  maxLength={1000}
                  onChange={(e) => {
                    setSheetUrl(e.target.value);
                    setError("");
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  Na planilha oficial da cidade, abra a aba e copie o endereço do navegador. Salvar
                  o vínculo não importa nem altera a escala.
                </p>
              </div>
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="animate-spin" />}
                {saving ? "Conferindo a aba…" : "Salvar vínculo"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
