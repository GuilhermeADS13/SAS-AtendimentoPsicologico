import { extractRawText } from "mammoth";
import { PDFParse } from "pdf-parse";
import { createWorker } from "tesseract.js";

const CHUNK_SIZE = 1800;
const CHUNK_OVERLAP = 250;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_PAGINAS_OCR = 20;
const LARGURA_OCR = 1000; // ~ a escala 1,5 de antes numa A4, e com teto em página gigante
const TEMPO_MAX_OCR_MS = 90_000;

export type ExtractedChunk = {
  content: string;
  pageNumber?: number;
  ocrConfidence?: number;
};

function normalizeText(text: string): string {
  return text.replace(/\u0000/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function chunkExtractedText(text: string, pageNumber?: number): ExtractedChunk[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const chunks: ExtractedChunk[] = [];
  let start = 0;
  let chunkIndex = 0;
  while (start < normalized.length) {
    const end = Math.min(start + CHUNK_SIZE, normalized.length);
    const content = normalized.slice(start, end).trim();
    if (content) chunks.push({ content, pageNumber });
    if (end >= normalized.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
    chunkIndex += 1;
  }
  return chunks;
}

/**
 * Cada página (ou o DOCX) inteira, sem cortes. Para quando o documento é o próprio
 * texto a guardar: os cortes do RAG se sobrepõem e repetiriam trechos.
 */
export function textoSemCortes(text: string, pageNumber?: number): ExtractedChunk[] {
  const content = normalizeText(text);
  return content ? [{ content, pageNumber }] : [];
}

export async function extractPdfText(buffer: Buffer, partir = chunkExtractedText, { ocr = true } = {}): Promise<ExtractedChunk[]> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const textChunks = result.pages.flatMap(page => partir(page.text, page.num));
    if (textChunks.length > 0) return textChunks.map(chunk => ({ ...chunk }));
    if (!ocr) return [];

    // PDF escaneado (sem texto): o OCR é caro e roda no próprio servidor. Teto de
    // páginas, de largura da imagem e de tempo, para um arquivo de 300 páginas não
    // segurar o servidor (auditoria de 07/12/2026, item 13). Um modelo de prontuário
    // ou contrato cabe com folga nas primeiras páginas.
    const screenshots = await parser.getScreenshot({
      first: MAX_PAGINAS_OCR, desiredWidth: LARGURA_OCR, imageBuffer: true, imageDataUrl: false,
    });
    const prazo = Date.now() + TEMPO_MAX_OCR_MS;
    const worker = await createWorker("por");
    try {
      const ocrChunks: ExtractedChunk[] = [];
      for (const page of screenshots.pages.slice(0, MAX_PAGINAS_OCR)) {
        if (Date.now() > prazo) break;
        const recognized = await worker.recognize(Buffer.from(page.data));
        ocrChunks.push(...partir(recognized.data.text, page.pageNumber).map(chunk => ({
          ...chunk,
          ocrConfidence: Math.max(0, Math.min(100, Number(recognized.data.confidence ?? 0))),
        })));
      }
      return ocrChunks;
    } finally {
      await worker.terminate();
    }
  } finally {
    await parser.destroy();
  }
}

export async function extractDocxText(buffer: Buffer, partir = chunkExtractedText): Promise<ExtractedChunk[]> {
  const result = await extractRawText({ buffer });
  return partir(result.value);
}

export async function extractClinicalDocument(
  buffer: Buffer,
  fileType: string,
  fileName: string,
  partir = chunkExtractedText,
  opcoes: { ocr?: boolean } = {},
): Promise<ExtractedChunk[]> {
  if (buffer.byteLength > MAX_FILE_BYTES) throw new Error("Documento excede o limite de 25 MB");
  const normalizedType = fileType.toLowerCase();
  const normalizedName = fileName.toLowerCase();
  if (normalizedType === "application/pdf" || normalizedName.endsWith(".pdf")) {
    return extractPdfText(buffer, partir, opcoes);
  }
  if (
    normalizedType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    normalizedName.endsWith(".docx")
  ) {
    return extractDocxText(buffer, partir);
  }
  throw new Error("Formato não suportado; somente PDF e DOCX podem ser indexados");
}
