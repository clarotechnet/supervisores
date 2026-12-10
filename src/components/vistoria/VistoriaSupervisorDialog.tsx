import { useId, useMemo, useRef, useState } from "react";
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
import { qualityCityKey } from "@/lib/quality-city";
import { nameKey, type QualityLogin } from "@/lib/quality-directory";
import {
  NO_VISTORIA_SUPERVISOR,
  VISTORIA_SUPERVISOR_BATCH_LIMIT,
  groupVistoriaSupervisorEdits,
  vistoriaCityLabel,
  vistoriaRecordKey,
  type VistoriaViewRow,
} from "@/lib/vistoria-supervisores";
import { vistoriaError } from "@/services/vistoria-supervisores";

const field = "h-9 w-full rounded-lg border border-border bg-background px-2 text-sm";
const namesToReject = new Set(["SEM SUPERVISOR", "SEM VINCULO", "NAO INFORMADO", "-"]);
const selectionFor = (records: readonly VistoriaViewRow[]) =>
  new Set(records.slice(0, VISTORIA_SUPERVISOR_BATCH_LIMIT).map(vistoriaRecordKey));

export function VistoriaSupervisorDialog({
  rows,
  directory,
  allRows,
  onClose,
  onSave,
}: {
  rows: VistoriaViewRow[];
  directory: readonly QualityLogin[];
  allRows: readonly VistoriaViewRow[];
  onClose: () => void;
  onSave: (rows: VistoriaViewRow[], supervisor: string | null) => Promise<void>;
}) {
  const groupSelectId = useId();
  const suggestionId = useId();
  const busy = useRef(false);
  const groups = useMemo(() => groupVistoriaSupervisorEdits(rows), [rows]);
  const [groupKey, setGroupKey] = useState(groups[0]?.key ?? "");
  const group = groups.find(({ key }) => key === groupKey);
  const [selection, setSelection] = useState(() => selectionFor(groups[0]?.records ?? []));
  const editing = rows.length === 1 && !!rows[0]?.supervisor_manual;
  const [name, setName] = useState(editing ? rows[0]!.supervisor_manual! : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const count = selection.size;
  const city = group?.city;
  const options = useMemo(() => {
    const names = new Map<string, string>();
    const append = (label: string) => {
      const key = nameKey(label);
      if (key && !names.has(key) && !namesToReject.has(key)) names.set(key, label.trim());
    };
    for (const person of directory)
      if (qualityCityKey(person.city) === city) append(person.supervisor);
    for (const row of allRows)
      if (row.city === city && row.supervisorKey !== NO_VISTORIA_SUPERVISOR)
        append(row.supervisorName);
    return [...names.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [allRows, city, directory]);
  const supervisor = name.trim().replace(/\s+/g, " ");
  const validName = !!nameKey(supervisor) && !namesToReject.has(nameKey(supervisor));
  const changed = !editing || supervisor !== rows[0]?.supervisor_manual;

  async function save(value: string | null) {
    if (!group || !count || busy.current || (value === null ? !editing : !validName || !changed))
      return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(
        group.records.filter((row) => selection.has(vistoriaRecordKey(row))),
        value,
      );
    } catch (reason) {
      setError(vistoriaError(reason));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar supervisor" : "Atribuir supervisor"}</DialogTitle>
          <DialogDescription>
            O vínculo vale apenas para as vistorias selecionadas e permanece após uma nova
            importação.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save(supervisor);
          }}
        >
          {groups.length > 1 && (
            <div className="grid gap-1 text-sm font-medium">
              <label htmlFor={groupSelectId}>Técnico e cidade</label>
              <select
                id={groupSelectId}
                className={field}
                value={groupKey}
                disabled={saving}
                onChange={(event) => {
                  const key = event.target.value;
                  setGroupKey(key);
                  setSelection(
                    selectionFor(groups.find((item) => item.key === key)?.records ?? []),
                  );
                  setName("");
                  setError("");
                }}
              >
                {groups.map(({ key, name, city, records }) => (
                  <option key={key} value={key}>
                    {name} · {vistoriaCityLabel(city)} ({records.length})
                  </option>
                ))}
              </select>
            </div>
          )}
          {group && (
            <fieldset className="min-w-0 space-y-2" disabled={saving}>
              <legend className="text-sm font-semibold">
                {group.name} · {vistoriaCityLabel(group.city)}
              </legend>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs text-muted-foreground">
                  {count.toLocaleString("pt-BR")} de {group.records.length.toLocaleString("pt-BR")}{" "}
                  selecionadas
                </span>
                {group.records.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelection(count ? new Set() : selectionFor(group.records))}
                  >
                    {count ? "Desmarcar seleção" : "Selecionar em grupo"}
                  </Button>
                )}
              </div>
              <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {group.records.map((row) => {
                  const key = vistoriaRecordKey(row);
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-start gap-2 px-3 py-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 accent-primary"
                        checked={selection.has(key)}
                        disabled={!selection.has(key) && count >= VISTORIA_SUPERVISOR_BATCH_LIMIT}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelection((previous) => {
                            const next = new Set(previous);
                            if (checked && next.size < VISTORIA_SUPERVISOR_BATCH_LIMIT)
                              next.add(key);
                            if (!checked) next.delete(key);
                            return next;
                          });
                        }}
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {formatShortDate(row.work_day)} · Contrato {row.contract}
                      </span>
                    </label>
                  );
                })}
              </div>
              {group.records.length > VISTORIA_SUPERVISOR_BATCH_LIMIT && (
                <p className="text-xs text-muted-foreground">Salve até 1.000 vistorias por vez.</p>
              )}
            </fieldset>
          )}
          <label className="grid gap-1 text-sm font-medium">
            Supervisor
            <input
              className={field}
              list={options.length ? suggestionId : undefined}
              value={name}
              maxLength={240}
              placeholder="Escolha uma sugestão ou digite o nome"
              disabled={saving}
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
            />
          </label>
          <datalist id={suggestionId}>
            {options.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
          {editing && (
            <p className="text-xs text-muted-foreground">
              Remover o vínculo manual volta a usar o arquivo ou o cadastro, se houver outro
              vínculo.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="flex-wrap gap-2">
            {editing && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => void save(null)}
                disabled={!count || saving}
              >
                Remover vínculo manual
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!count || !validName || !changed || saving}>
              {saving ? "Salvando…" : "Salvar vínculo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
