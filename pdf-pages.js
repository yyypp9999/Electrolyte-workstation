export function preparePageCanvas(page, width) {
  const natural = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / natural.width });
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', `PDF 第 ${page.pageNumber} 页`);
  const ratio = Math.min(devicePixelRatio || 1, 2, 4096 / Math.max(viewport.width, viewport.height));
  canvas.width = Math.max(1, Math.ceil(viewport.width * ratio));
  canvas.height = Math.max(1, Math.ceil(viewport.height * ratio));
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const task = page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
  return { canvas, viewport, task };
}

export class ContinuousPages {
  constructor(pdf, list, viewer, width) {
    this.pdf = pdf;
    this.list = list;
    this.viewer = viewer;
    this.width = width;
    this.mounted = new Set();
    this.pages = Array.from({ length: pdf.numPages }, (_, index) => {
      const paper = document.createElement('div');
      paper.className = 'paper scroll-paper';
      paper.dataset.pdfPage = String(index + 1);
      paper.style.width = `${width}px`;
      paper.style.height = `${width * Math.SQRT2}px`;
      return { paper };
    });
    list.replaceChildren(...this.pages.map(({ paper }) => paper));
  }

  dispose() {
    this.disposed = true;
    for (const record of this.mounted) record.task?.cancel();
    this.list.replaceChildren();
  }

  paper(number) {
    return this.pages[number - 1]?.paper;
  }

  ready(number) {
    return Boolean(this.pages[number - 1]?.canvas);
  }

  render(number) {
    const record = this.pages[number - 1];
    if (!record || this.disposed) return Promise.resolve();
    if (!record.promise) {
      this.mounted.add(record);
      record.attempt = Symbol();
      record.promise = this.renderRecord(record, number, record.attempt);
    }
    return record.promise;
  }

  async renderRecord(record, number, attempt) {
    try {
      const page = await this.pdf.getPage(number);
      if (this.disposed || record.attempt !== attempt) return;
      const { canvas, task, viewport } = preparePageCanvas(page, this.width);
      record.task = task;
      await task.promise;
      if (this.disposed || !this.mounted.has(record) || record.task !== task) return;
      const previous = record.paper.getBoundingClientRect();
      record.paper.style.height = `${viewport.height}px`;
      if (previous.bottom <= this.viewer.getBoundingClientRect().top) {
        this.viewer.scrollTop += viewport.height - previous.height;
      }
      record.paper.prepend(canvas);
      record.canvas = canvas;
    } catch (error) {
      if (!this.disposed && record.attempt === attempt && error?.name !== 'RenderingCancelledException') {
        record.paper.dataset.error = '无法显示此页';
      }
    }
  }

  activePage() {
    const bounds = this.viewer.getBoundingClientRect();
    const center = (bounds.top + bounds.bottom) / 2;
    let first = 0;
    let last = this.pages.length - 1;
    while (first < last) {
      const middle = (first + last) >> 1;
      if (this.pages[middle].paper.getBoundingClientRect().bottom >= center) last = middle;
      else first = middle + 1;
    }
    return first + 1;
  }

  warm(number) {
    const neighbors = new Set();
    const radius = Math.max(2, Math.ceil(this.viewer.clientHeight / this.width));
    const keep = (page) => {
      const record = this.pages[page - 1];
      if (!record) return;
      neighbors.add(record);
      void this.render(page);
    };
    keep(number);
    for (let distance = 1; distance <= radius; distance++) {
      keep(number + distance);
      keep(number - distance);
    }
    for (const record of this.mounted) {
      if (neighbors.has(record)) continue;
      record.task?.cancel();
      record.attempt = null;
      record.task = null;
      record.canvas?.remove();
      record.canvas = null;
      record.promise = null;
      this.mounted.delete(record);
    }
  }

  align(number) {
    const paper = this.paper(number);
    const bounds = this.viewer.getBoundingClientRect();
    this.viewer.scrollTop += paper.getBoundingClientRect().top - bounds.top - 14;
  }
}
