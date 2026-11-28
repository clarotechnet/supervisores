import type { VtPaymentClosure } from "./vt-payment-closure";

export type VtPaymentClosureFormat = "xlsx" | "pdf" | "png";

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

async function pagesToPng(pages: string[], width: number, height: number) {
  const gap = 12;
  const totalHeight = pages.length * height + (pages.length - 1) * gap;
  const scale = Math.min(2, 8192 / totalHeight);
  if (scale < 1)
    throw Error("O fechamento é longo demais para uma única imagem. Baixe em PDF ou Excel.");

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(totalHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) throw Error("Imagem indisponível neste navegador. Baixe em PDF ou Excel.");
  context.scale(scale, scale);
  context.fillStyle = "#e5ebf1";
  context.fillRect(0, 0, width, totalHeight);
  for (const [index, svg] of pages.entries()) {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      context.drawImage(image, 0, index * (height + gap), width, height);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(Error("Não foi possível gerar a imagem."))),
      "image/png",
    );
  });
}

export async function downloadVtPaymentClosure(
  report: VtPaymentClosure,
  format: VtPaymentClosureFormat,
) {
  const filename = `${report.file}.${format}`;
  if (format === "xlsx") {
    const { buildVtPaymentClosureWorkbook } = await import("./vt-payment-closure-xlsx");
    const workbook = await buildVtPaymentClosureWorkbook(report);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    download(
      new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      filename,
    );
    return;
  }

  const { buildVtPaymentClosureVisual } = await import("./vt-payment-closure-visual");
  const visual = await buildVtPaymentClosureVisual(report);
  if (format === "pdf") {
    const bytes = Uint8Array.from(await visual.pdfBytes());
    download(new Blob([bytes], { type: "application/pdf" }), filename);
    return;
  }
  download(await pagesToPng(visual.svgPages(), visual.width, visual.height), filename);
}
