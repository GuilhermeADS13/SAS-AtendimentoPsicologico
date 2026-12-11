import type { TextoDaDeclaracao, textoDoTermoDeEntrega } from "@shared/declaracaoPsicologica";

type TermoDeEntrega = ReturnType<typeof textoDoTermoDeEntrega>;

/**
 * Declaração em PDF (A4), com o texto de shared/declaracaoPsicologica.ts. Toda lauda
 * da declaração sai numerada e a assinatura fica na última (art. 5º, § 8º, da
 * Resolução CFP nº 06/2019). O termo de entrega, se pedido, vem numa página à parte.
 * Sem marca do VozInterior: é um documento da psicóloga.
 */
export async function declaracaoEmPdf(texto: TextoDaDeclaracao, termo?: TermoDeEntrega): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const largura = doc.internal.pageSize.getWidth();
  const altura = doc.internal.pageSize.getHeight();
  const margem = 72;
  const util = largura - margem * 2;
  const entrelinha = 12 * 1.7;
  let y = 110;
  const caber = (alturaDoBloco: number) => {
    if (y + alturaDoBloco <= altura - 80) return;
    doc.addPage();
    y = 90;
  };
  const paragrafo = (texto: string) => {
    const linhas = doc.splitTextToSize(texto, util) as string[];
    linhas.forEach((linha, i) => {
      caber(entrelinha);
      // Justificado como documento formal; a última linha do parágrafo fica à esquerda.
      if (i < linhas.length - 1) doc.text(linha, margem, y, { maxWidth: util, align: "justify" });
      else doc.text(linha, margem, y);
      y += entrelinha;
    });
    y += 12;
  };
  const assinar = (linhas: string[], x: number, largura: number, destacarNome = true) => {
    doc.setDrawColor("#555555");
    doc.setLineWidth(0.6);
    doc.line(x, y, x + largura, y);
    let yLinha = y + 16;
    linhas.forEach((linha, i) => {
      doc.setFont("helvetica", destacarNome && i === 0 ? "bold" : "normal");
      doc.setFontSize(destacarNome ? 11 : 10);
      doc.text(linha, x + largura / 2, yLinha, { align: "center" });
      yLinha += 15;
    });
  };

  doc.setTextColor("#1a1a1a");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(texto.titulo, largura / 2, y, { align: "center" });
  y += 56;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(12);
  for (const p of texto.corpo) paragrafo(p);
  y += 16;
  caber(16 + 120);
  doc.text(texto.local, margem, y);
  y += 96;
  assinar(texto.assinatura, (largura - 280) / 2, 280);

  // Numeração das laudas da declaração (o termo é outro documento e fica de fora).
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor("#777777");
    doc.text(`Página ${i} de ${paginas}`, largura / 2, altura - 40, { align: "center" });
  }
  doc.setPage(paginas);
  doc.setTextColor("#1a1a1a");

  if (termo) {
    doc.addPage();
    y = 110;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text(termo.titulo, largura / 2, y, { align: "center" });
    y += 56;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(12);
    for (const p of termo.corpo) paragrafo(p);
    y += 90;
    const larguraDaLinha = (util - 40) / 2;
    assinar([termo.assinaturas[0]], margem, larguraDaLinha, false);
    assinar([termo.assinaturas[1]], margem + larguraDaLinha + 40, larguraDaLinha, false);
  }

  return doc.output("blob");
}

/** A mesma declaração em Word (.docx), para imprimir no papel timbrado ou ajustar o texto. */
export async function declaracaoEmWord(texto: TextoDaDeclaracao, termo?: TermoDeEntrega): Promise<Blob> {
  const { AlignmentType, Document, Footer, Packer, PageNumber, Paragraph, TextRun } = await import("docx");
  const fonte = "Arial";
  const titulo = (t: string) =>
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 720 },
      children: [new TextRun({ text: t, bold: true, size: 32, font: fonte })],
    });
  const corpo = (t: string) =>
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { after: 240, line: 408 },
      children: [new TextRun({ text: t, size: 24, font: fonte })],
    });
  const linhaDeAssinatura = (linhas: string[], antes: number, destacarNome = true) => [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: antes },
      children: [new TextRun({ text: "______________________________________", color: "555555", font: fonte })],
    }),
    ...linhas.map(
      (l, i) =>
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: l, bold: destacarNome && i === 0, size: destacarNome ? 22 : 20, font: fonte })],
        }),
    ),
  ];
  const rodape = (comNumero: boolean) =>
    new Footer({
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: comNumero
            ? [
                new TextRun({
                  children: ["Página ", PageNumber.CURRENT, " de ", PageNumber.TOTAL_PAGES_IN_SECTION],
                  size: 18,
                  color: "777777",
                  font: fonte,
                }),
              ]
            : [],
        }),
      ],
    });

  const sections = [
    {
      footers: { default: rodape(true) },
      children: [
        titulo(texto.titulo),
        ...texto.corpo.map(corpo),
        new Paragraph({ spacing: { before: 360 }, children: [new TextRun({ text: texto.local, size: 24, font: fonte })] }),
        ...linhaDeAssinatura(texto.assinatura, 1440),
      ],
    },
  ];
  if (termo) {
    // Seção nova = página nova; o rodapé vazio impede que herde a numeração da declaração.
    sections.push({
      footers: { default: rodape(false) },
      children: [
        titulo(termo.titulo),
        ...termo.corpo.map(corpo),
        ...linhaDeAssinatura([termo.assinaturas[0]], 1200, false),
        ...linhaDeAssinatura([termo.assinaturas[1]], 960, false),
      ],
    });
  }
  return Packer.toBlob(new Document({ sections }));
}
