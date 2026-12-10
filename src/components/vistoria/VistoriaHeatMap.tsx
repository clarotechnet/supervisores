import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  VISTORIA_HEAT_COLORS,
  VISTORIA_MAP_SOURCE,
  type VistoriaHeatData,
} from "@/lib/vistoria-geography";
import { VistoriaHeatPlot } from "./VistoriaHeatPlot";
import { VistoriaStreetMap } from "./VistoriaStreetMap";

const number = new Intl.NumberFormat("pt-BR");

export function VistoriaHeatLegend() {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-xs">
      Menor volume
      <span
        aria-hidden="true"
        className="h-2 w-16 rounded-full"
        style={{ background: `linear-gradient(90deg, ${VISTORIA_HEAT_COLORS.join(", ")})` }}
      />
      Maior volume
    </span>
  );
}

export function VistoriaHeatCoverage({
  mapped,
  unmapped,
}: Pick<VistoriaHeatData, "mapped" | "unmapped">) {
  return (
    <>
      {number.format(mapped)} no mapa · {number.format(unmapped)} sem bairro localizado
    </>
  );
}

export function VistoriaHeatMap({ heat }: { heat: VistoriaHeatData }) {
  const [layer, setLayer] = useState<"street" | "ibge">("street");
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Mapa de calor · vistorias por bairro</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Manchas aproximadas no centro dos bairros, não no endereço do atendimento.
          </p>
        </div>
        {heat.mapped > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Camada do mapa de calor" className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant={layer === "street" ? "secondary" : "outline"}
                aria-pressed={layer === "street"}
                onClick={() => setLayer("street")}
              >
                Mapa de ruas
              </Button>
              <Button
                type="button"
                size="sm"
                variant={layer === "ibge" ? "secondary" : "outline"}
                aria-pressed={layer === "ibge"}
                onClick={() => setLayer("ibge")}
              >
                Limites IBGE
              </Button>
            </div>
            <VistoriaHeatLegend />
          </div>
        )}
      </div>
      <div className={`mt-3 grid gap-3 ${heat.regions.length > 1 ? "2xl:grid-cols-2" : ""}`}>
        {heat.regions.map((region) => (
          <div key={region.city} className="min-w-0 rounded-lg border border-border p-3">
            <h3 className="text-sm font-semibold">{region.label}</h3>
            <p className="mb-2 mt-1 text-xs text-muted-foreground">
              <VistoriaHeatCoverage {...region} />
            </p>
            {region.mapped ? (
              layer === "street" ? (
                <VistoriaStreetMap region={region} maximum={heat.maximum} />
              ) : (
                <VistoriaHeatPlot region={region} maximum={heat.maximum} />
              )
            ) : (
              <p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">
                Nenhum bairro pôde ser localizado neste recorte.
              </p>
            )}
            {region.areas.length > 0 && (
              <>
                <h4 className="mt-3 text-xs font-semibold">Volume por bairro informado</h4>
                <ul className="mt-1 max-h-36 divide-y divide-border overflow-y-auto">
                  {region.areas.map((area) => (
                    <li
                      key={area.key}
                      className="flex items-start justify-between gap-3 py-1.5 text-xs"
                    >
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {area.label}
                        {!area.point && (
                          <span className="text-muted-foreground"> · fora do mapa</span>
                        )}
                      </span>
                      <strong className="tabular-nums">{number.format(area.count)}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Registros fora do mapa continuam no total. Base cartográfica:{" "}
        <a href={VISTORIA_MAP_SOURCE} target="_blank" rel="noreferrer" className="underline">
          IBGE
        </a>
        .
      </p>
    </section>
  );
}
