/**
 * Turning a page into a PDF takes Electron's browser engine, which only an Electron process has.
 * As with API keys (secrets.ts), the running process installs the way to reach it: the window's
 * main process prints itself; the plain-Node MCP child asks its Electron parent.
 */
export interface PrintJob {
  html: string;
  /** Running header and footer as printToPDF templates; empty for none. */
  header: string;
  footer: string;
}
type Printer = (job: PrintJob) => Promise<Buffer>;

let printer: Printer = async () => {
  throw new Error('PDF files can only be made from the JobTracker app.');
};

export function setPdfPrinter(fn: Printer) {
  printer = fn;
}

export function printPdf(job: PrintJob): Promise<Buffer> {
  return printer(job);
}
