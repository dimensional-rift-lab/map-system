/** Saves a text file to the device: through Claude when the page runs there, as a normal download elsewhere. */
export class FileSaver {
  constructor(env) { this.env = env; }

  /** Resolves to 'saved', 'declined' or 'unavailable'. */
  async save(filename, text, mimeType = 'application/json') {
    if (this.env.onWeb) return this.download(filename, text, mimeType);
    try {
      const dl = await window.claude?.use?.('downloads');
      if (!dl) return 'unavailable';
      await dl.save({ filename, data: text, mimeType });
      return 'saved';
    } catch (e) { return e?.code === 'declined' || /declin|cancel/i.test(e?.message || '') ? 'declined' : 'unavailable'; }
  }

  download(filename, text, mimeType) {
    const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return 'saved';
  }
}
