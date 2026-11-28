import { useMemo, useState } from "react";
import { FileSpreadsheet, FileText, ImageDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { vtPaymentClosure, type VtPaymentClosureSource } from "@/lib/vt-payment-closure";
import type { VtPaymentClosureFormat } from "@/lib/vt-payment-closure-download";

const buttons = [
  { format: "png", label: "Imagem PNG", icon: ImageDown },
  { format: "pdf", label: "PDF", icon: FileText },
  { format: "xlsx", label: "Excel (.xlsx)", icon: FileSpreadsheet },
] as const;

export function VtPaymentClosureActions({ period }: { period: VtPaymentClosureSource }) {
  const report = useMemo(() => vtPaymentClosure(period), [period]);
  const [exporting, setExporting] = useState<VtPaymentClosureFormat | null>(null);

  if (!report) return null;

  async function exportClosure(format: VtPaymentClosureFormat) {
    if (!report || exporting) return;
    setExporting(format);
    try {
      const { downloadVtPaymentClosure } = await import("@/lib/vt-payment-closure-download");
      await downloadVtPaymentClosure(report, format);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível exportar o fechamento.",
      );
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Exportar fechamento">
      {buttons.map(({ format, label, icon: Icon }) => (
        <Button
          key={format}
          type="button"
          variant="outline"
          size="sm"
          disabled={exporting !== null}
          onClick={() => void exportClosure(format)}
        >
          {exporting === format ? <Loader2 className="animate-spin" /> : <Icon />}
          {label}
        </Button>
      ))}
    </div>
  );
}
