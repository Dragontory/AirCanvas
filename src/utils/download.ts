/** Saves text as a file through the browser's download mechanism (no network involved). */
export function downloadText(fileName: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on the next task: some browsers start the download asynchronously.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
