// components/Editor/PasteHandler.js
import { BLOCK_TYPES } from './DocumentEngine';

/**
 * Notes:
 * - We keep structure like Google Docs: block elements become blocks; inline is preserved as sanitized HTML.
 * - Unknown tags are stripped; allowed inline styles are whitelisted.
 */

const INLINE_ALLOWED_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 's', 'del', 'span', 'sub', 'sup', 'code', 'kbd',
  'mark', 'a', 'br', 'wbr'
]);

const INLINE_ALLOWED_STYLES = new Set([
  'color', 'background-color', 'font-weight', 'font-style', 'text-decoration',
  'text-decoration-line', 'text-decoration-style', 'text-decoration-color',
  'font-size', 'font-family', 'letter-spacing', 'word-spacing'
]);

const URL_ATTRS = new Set(['href', 'src']);

function sanitizeUrl(url) {
  try {
    const u = new URL(url, window.location.origin);
    const bad = ['javascript:', 'data:vbscript', 'vbscript:', 'file:'];
    if (bad.some(prefix => u.protocol.toLowerCase().startsWith(prefix))) return '#';
    return u.toString();
  } catch {
    return '#';
  }
}

function keepAttrs(el, allowedExtra = []) {
  const out = {};
  const allow = new Set(['class', 'title', ...allowedExtra]);
  for (const attr of Array.from(el.attributes || [])) {
    const name = attr.name.toLowerCase();
    if (URL_ATTRS.has(name)) {
      out[name] = sanitizeUrl(attr.value);
    } else if (allow.has(name)) {
      out[name] = attr.value;
    } else if (name === 'style') {
      const style = el.style;
      const kept = [];
      INLINE_ALLOWED_STYLES.forEach(p => {
        const v = style.getPropertyValue(p);
        if (v) kept.push(`${p}: ${v}`);
      });
      if (kept.length) out.style = kept.join('; ');
    }
  }
  return out;
}

function attrsToString(attrs) {
  return Object.entries(attrs)
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`)
    .join(' ');
}

function escapeText(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Serialize a node to *sanitized* inline HTML we can store in paragraph/list/table cells */
function serializeInline(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeText(node.nodeValue || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const tag = node.tagName.toLowerCase();

  // line breaks are okay
  if (tag === 'br' || tag === 'wbr') return `<${tag}>`;

  // links allowed
  if (tag === 'a') {
    const attrs = keepAttrs(node, ['href', 'rel', 'target']);
    if (!attrs.rel) attrs.rel = 'noopener noreferrer';
    if (!attrs.target) attrs.target = '_blank';
    const inner = Array.from(node.childNodes).map(serializeInline).join('');
    return `<a ${attrsToString(attrs)}>${inner}</a>`;
  }

  // allow classic inline tags + span with limited styles
  if (INLINE_ALLOWED_TAGS.has(tag)) {
    const attrs = keepAttrs(node, ['style']);
    const inner = Array.from(node.childNodes).map(serializeInline).join('');
    return `<${tag}${Object.keys(attrs).length ? ' ' + attrsToString(attrs) : ''}>${inner}</${tag}>`;
  }

  // If someone pasted block content inside a span, just serialize children
  return Array.from(node.childNodes).map(serializeInline).join('');
}

/** Removes MS Office / Google Docs noise but keeps user-visible HTML */
function stripOfficeCruft(container) {
  // 1) Remove HTML comments
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_COMMENT);
  const comments = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) comments.push(n);
  comments.forEach(n => n.parentNode && n.parentNode.removeChild(n));

  // 2) Remove obvious non-content tags inside the pasted fragment
  container.querySelectorAll('style, script, noscript, meta, link').forEach(n => n.remove());

  // 3) Clean MS Office / Google Docs extras without invalid selectors
  const toRemove = [];
  container.querySelectorAll('*').forEach(el => {
    const tag = (el.tagName || '').toLowerCase();

    // MSO/Word puts namespaced tags like 'o:p', 'v:shape', 'w:sdt', etc.
    if (tag.includes(':')) {
      if (tag === 'o:p') {
        // Preserve spacing where <o:p> was used
        el.replaceWith(document.createTextNode('\u00A0'));
      } else {
        toRemove.push(el); // drop other namespaced elements
      }
      return;
    }

    // Remove mso-* inline styles
    if (el.style) {
      [...el.style].forEach(p => {
        if (p && p.toLowerCase().startsWith('mso-')) el.style.removeProperty(p);
      });
    }

    // Remove noisy attributes
    [...el.attributes].forEach(a => {
      const name = a.name.toLowerCase();
      if (name.startsWith('data-') || name.startsWith('xmlns:')) {
        el.removeAttribute(a.name);
      }
    });
  });
  toRemove.forEach(el => el.remove());
}

/** Normalizes whitespace in PRE while keeping newlines/tabs */
function getPreText(node) {
  let text = '';
  node.childNodes.forEach(ch => {
    if (ch.nodeType === Node.TEXT_NODE) text += ch.nodeValue || '';
    else if (ch.nodeType === Node.ELEMENT_NODE && ch.tagName.toLowerCase() === 'br') text += '\n';
    else text += getPreText(ch);
  });
  return text.replace(/\r\n/g, '\n');
}

export class HTMLToBlocksParser {
  constructor(documentEngine) {
    this.documentEngine = documentEngine;
  }

  parseHTML(htmlContent) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlContent, 'text/html');

    // Sanitize/normalize the doc body before walking
    stripOfficeCruft(doc.body);

    const out = [];
    Array.from(doc.body.childNodes).forEach(n => this.extractBlocksFromNode(n, out));
    return out;
  }

  extractBlocksFromNode(node, out = []) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.nodeValue || '').trim();
      if (t) out.push(this.documentEngine.createBlock(BLOCK_TYPES.PARAGRAPH, escapeText(t)));
      return out;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return out;

    const tag = node.tagName.toLowerCase();

    // Block types (explicit)
    if (/^h[1-6]$/.test(tag)) {
      out.push(
        this.documentEngine.createBlock(
          BLOCK_TYPES.HEADING,
          serializeInline(node),
          { level: parseInt(tag[1], 10) }
        )
      );
      return out;
    }

    if (tag === 'p') {
      const content = serializeInline(node);
      if (content.replace(/<br\s*\/?>/gi, '').trim().length) {
        const align = node.style?.textAlign || null;
        const meta = {};
        if (align) meta.align = align;
        out.push(this.documentEngine.createBlock(BLOCK_TYPES.PARAGRAPH, content, meta));
      }
      return out;
    }

    if (tag === 'div' || tag === 'section' || tag === 'article') {
      // Wrapper: if only inline children, treat as paragraph; else recurse
      const hasBlockChild = Array.from(node.children).some(ch => this.isBlockTag(ch.tagName.toLowerCase()));
      if (!hasBlockChild) {
        const content = serializeInline(node);
        if (content.trim()) out.push(this.documentEngine.createBlock(BLOCK_TYPES.PARAGRAPH, content));
      } else {
        Array.from(node.childNodes).forEach(ch => this.extractBlocksFromNode(ch, out));
      }
      return out;
    }

    if (tag === 'blockquote' || tag === 'q') {
      const content = serializeInline(node);
      out.push(this.documentEngine.createBlock(BLOCK_TYPES.QUOTE, content));
      return out;
    }

    if (tag === 'pre' || tag === 'code') {
      const text = tag === 'pre' ? getPreText(node) : node.textContent || '';
      // language hints (e.g. <pre class="language-js">)
      const cls = (node.getAttribute('class') || '').toLowerCase();
      const lang =
        (node.getAttribute('data-language') || '').toLowerCase() ||
        (cls.match(/language-([a-z0-9+#-]+)/) || [])[1] ||
        (cls.match(/lang-([a-z0-9+#-]+)/) || [])[1] ||
        null;
      out.push(this.documentEngine.createBlock(BLOCK_TYPES.CODE, text, { language: lang || undefined }));
      return out;
    }

    if (tag === 'hr') {
      out.push(this.documentEngine.createBlock(BLOCK_TYPES.DIVIDER));
      return out;
    }

    if (tag === 'img' || tag === 'figure') {
      const block = this.processImage(node);
      if (block) out.push(block);
      return out;
    }

    if (tag === 'ul' || tag === 'ol') {
      out.push(this.listToBlock(node));
      return out;
    }

    if (tag === 'table') {
      out.push(this.tableToBlock(node));
      return out;
    }

    if (tag === 'br') {
      // Treat lonely BR as empty paragraph break
      out.push(this.documentEngine.createBlock(BLOCK_TYPES.PARAGRAPH, ''));
      return out;
    }

    // Fallback: recurse into children
    Array.from(node.childNodes).forEach(ch => this.extractBlocksFromNode(ch, out));
    return out;
  }

  isBlockTag(tag) {
    return (
      /^h[1-6]$/.test(tag) ||
      ['p','div','section','article','blockquote','pre','code','ul','ol','table','hr','figure'].includes(tag)
    );
  }

  processImage(element) {
    if (element.tagName.toLowerCase() === 'figure') {
      const img = element.querySelector('img');
      if (!img) return null;
      const caption = element.querySelector('figcaption')?.textContent?.trim() || null;
      const base = this.imageBlockFromImg(img);
      if (caption) base.metadata.caption = caption;
      return base;
    }
    return this.imageBlockFromImg(element);
  }

  imageBlockFromImg(img) {
    const src = img.getAttribute('src') || '';
    if (!src) return null;
    const alt = img.getAttribute('alt') || '';
    const width = parseInt(img.getAttribute('width') || img.width || 0, 10) || null;
    const height = parseInt(img.getAttribute('height') || img.height || 0, 10) || null;
    const isDataUrl = /^data:/i.test(src);
    const meta = {
      type: isDataUrl ? 'data' : 'external',
      alt, width, height,
      align: img.style?.float || img.style?.textAlign || null
    };
    return this.documentEngine.createBlock(BLOCK_TYPES.IMAGE, src, meta);
  }

  listToBlock(listEl) {
    const isOrdered = listEl.tagName.toLowerCase() === 'ol';
    const items = [];
    const levels = [];

    const walk = (ulOrOl, depth = 0) => {
      ulOrOl.querySelectorAll(':scope > li').forEach(li => {
        const contentParts = [];
        // everything in the LI that is not a nested list becomes the item content
        Array.from(li.childNodes).forEach(n => {
          if (n.nodeType === Node.ELEMENT_NODE && (n.tagName.toLowerCase() === 'ul' || n.tagName.toLowerCase() === 'ol')) {
            // nested list handled after
          } else {
            contentParts.push(serializeInline(n));
          }
        });
        const content = contentParts.join('').trim();
        if (content) {
          items.push(content);
          levels.push(depth);
        }
        // nested
        Array.from(li.children).forEach(ch => {
          if (ch.tagName && (ch.tagName.toLowerCase() === 'ul' || ch.tagName.toLowerCase() === 'ol')) {
            walk(ch, depth + 1);
          }
        });
      });
    };

    walk(listEl, 0);

    return this.documentEngine.createBlock(
      BLOCK_TYPES.LIST,
      items,
      { listType: isOrdered ? 'numbered' : 'bulleted', levels }
    );
  }

  tableToBlock(table) {
    const headers = [];
    const rows = [];
    const meta = { cell: [] };

    const caption = table.querySelector(':scope > caption')?.textContent?.trim();
    if (caption) meta.caption = caption;

    // Collect header cells either from THEAD or first TR of TBODY/TRs composed of THs
    const theadRow =
      table.querySelector(':scope > thead > tr') ||
      (() => {
        const first = table.querySelector(':scope > tbody > tr') || table.querySelector(':scope > tr');
        if (!first) return null;
        const allTh = Array.from(first.children).every(c => c.tagName.toLowerCase() === 'th');
        return allTh ? first : null;
      })();

    if (theadRow) {
      const ths = Array.from(theadRow.children);
      headers.push(...ths.map(th => serializeInline(th)));
      meta.cell.push(ths.map(th => this.cellMeta(th)));
    }

    // Gather body rows
    const bodyRows = [];
    const bodies = table.querySelectorAll(':scope > tbody');
    if (bodies.length) bodies.forEach(b => bodyRows.push(...b.querySelectorAll(':scope > tr')));
    else bodyRows.push(...table.querySelectorAll(':scope > tr'));

    bodyRows.forEach(tr => {
      // Skip the THEAD row we already copied (if it sits in TBODY)
      if (tr === theadRow) return;
      const cells = Array.from(tr.children);
      rows.push(cells.map(td => serializeInline(td)));
      meta.cell.push(cells.map(td => this.cellMeta(td)));
    });

    // Column widths (if present)
    const colEls = table.querySelectorAll(':scope > colgroup > col');
    if (colEls.length) meta.columnWidths = Array.from(colEls).map(c => c.getAttribute('width') || null);

    return this.documentEngine.createBlock(
      BLOCK_TYPES.TABLE,
      { headers, rows, meta }
    );
  }

  cellMeta(cellEl) {
    const tag = cellEl.tagName.toLowerCase();
    const align = cellEl.getAttribute('align') || cellEl.style?.textAlign || null;
    const valign = cellEl.getAttribute('valign') || cellEl.style?.verticalAlign || null;
    const colspan = parseInt(cellEl.getAttribute('colspan') || '1', 10);
    const rowspan = parseInt(cellEl.getAttribute('rowspan') || '1', 10);
    const styles = keepAttrs(cellEl, ['style']).style || null;
    return { th: tag === 'th', align, valign, colspan, rowspan, style: styles };
  }
}

/**
 * Paste Handler
 */
export class PasteHandler {
  constructor(documentEngine) {
    this.documentEngine = documentEngine;
    this.parser = new HTMLToBlocksParser(documentEngine);
  }

  async handlePaste(event, editorElement) {
    event.preventDefault();

    const cb = event.clipboardData || window.clipboardData;
    const htmlData = cb.getData('text/html');
    const textData = cb.getData('text/plain');

    let blocks = [];

    if (htmlData && htmlData.trim()) {
      blocks = await this.parseHTMLContent(htmlData);
    } else if (textData && textData.trim()) {
      blocks = this.parseTextToBlocks(textData);
    }

    if (blocks.length === 0) return;

    this.insertBlocks(blocks, editorElement);
  }

  async parseHTMLContent(htmlData) {
    const blocks = this.parser.parseHTML(htmlData);
    const processed = [];

    for (const block of blocks) {
      if (!block) continue;
      if (block.type === BLOCK_TYPES.IMAGE) {
        processed.push(await this.processImageBlock(block));
      } else {
        processed.push(block);
      }
    }
    return processed;
  }

  async processImageBlock(imageBlock) {
    const { content, metadata } = imageBlock;
    if (metadata?.type === 'external') {
      // Mark as loading; your async image loader can later swap in data URLs
      imageBlock.metadata.loading = true;
      imageBlock.metadata.error = null;
      // (Optionally) kick off a background fetch in your app code.
    }
    return imageBlock;
  }

  /** Plain-text → blocks, with TSV + ASCII grid detection */
  parseTextToBlocks(text) {
    // Try TSV (tabs in multiple lines with the same column count)
    const lines = text.replace(/\r\n/g, '\n').split('\n').filter(l => l.length);
    const looksLikeTSV = lines.length > 1 && lines.every(l => /\t/.test(l));
    if (looksLikeTSV) {
      const rows = lines.map(l => l.split('\t').map(c => escapeText(c)));
      const headers = rows.shift();
      return [this.documentEngine.createBlock(BLOCK_TYPES.TABLE, { headers, rows, meta: { source: 'tsv' } })];
    }

    // Try ASCII grid tables (e.g., +---+---+ / | a | b |)
    if (this.isAsciiGrid(text)) {
      const { headers, rows } = this.parseAsciiGrid(text);
      return [this.documentEngine.createBlock(BLOCK_TYPES.TABLE, { headers, rows, meta: { source: 'ascii' } })];
    }

    // Markdown-ish headings and blockquotes and code fences
    const blocks = [];
    let inFence = false;
    let fenceLang = null;
    let fenceBuffer = [];

    for (let raw of lines) {
      const line = raw;

      const fence = line.match(/^```(\w+)?\s*$/);
      if (fence) {
        if (!inFence) {
          inFence = true;
          fenceLang = (fence[1] || '').toLowerCase() || null;
          fenceBuffer = [];
        } else {
          blocks.push(this.documentEngine.createBlock(BLOCK_TYPES.CODE, fenceBuffer.join('\n'), { language: fenceLang || undefined }));
          inFence = false; fenceLang = null; fenceBuffer = [];
        }
        continue;
      }
      if (inFence) { fenceBuffer.push(line); continue; }

      if (/^#{1,6}\s+/.test(line)) {
        const level = Math.min(6, line.match(/^#+/)[0].length);
        const content = escapeText(line.replace(/^#{1,6}\s+/, ''));
        blocks.push(this.documentEngine.createBlock(BLOCK_TYPES.HEADING, content, { level }));
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const content = escapeText(line.replace(/^\s*>\s?/, ''));
        blocks.push(this.documentEngine.createBlock(BLOCK_TYPES.QUOTE, content));
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        // simple bullets; we gather consecutive list lines
        const list = [];
        let i = lines.indexOf(raw);
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          list.push(escapeText(lines[i].replace(/^\s*[-*]\s+/, '')));
          i++;
        }
        blocks.push(this.documentEngine.createBlock(BLOCK_TYPES.LIST, list, { listType: 'bulleted' }));
        // skip consumed
        lines.splice(lines.indexOf(raw), list.length - 1);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const list = [];
        let i = lines.indexOf(raw);
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          list.push(escapeText(lines[i].replace(/^\s*\d+\.\s+/, '')));
          i++;
        }
        blocks.push(this.documentEngine.createBlock(BLOCK_TYPES.LIST, list, { listType: 'numbered' }));
        lines.splice(lines.indexOf(raw), list.length - 1);
        continue;
      }

      blocks.push(this.documentEngine.createBlock(BLOCK_TYPES.PARAGRAPH, escapeText(line)));
    }

    return blocks;
  }

  isAsciiGrid(text) {
    const lines = text.split('\n').map(l => l.trim());
    const hasBorders = lines.some(l => /^\+[-+]+$/.test(l));
    const hasCells = lines.some(l => /^\|.+\|$/.test(l));
    return hasBorders && hasCells;
  }

  parseAsciiGrid(text) {
    const rows = [];
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/^\|.+\|$/.test(line)) {
        const cells = line
          .slice(1, -1)
          .split('|')
          .map(c => escapeText(c.trim()));
        rows.push(cells);
      }
    }
    const headers = rows.length ? rows[0] : [];
    return { headers, rows: rows.slice(1) };
  }

  insertBlocks(blocks, editorElement) {
    const selection = window.getSelection();
    let inserted = false;
    let lastInsertedBlockId = null;

    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      let node = range.startContainer;
      while (node && !(node instanceof Element)) node = node.parentElement;
      while (node && !node.dataset?.blockId) node = node.parentElement;

      if (node?.dataset?.blockId) {
        const currentId = node.dataset.blockId;
        const allBlocks = this.documentEngine.getAllBlocks();
        const idx = allBlocks.findIndex(b => b.id === currentId);
        const linear = [...allBlocks];
        blocks.forEach((b, i) => linear.splice(idx + 1 + i, 0, b));
        // Remember the last inserted block for cursor positioning
        if (blocks.length > 0) {
          lastInsertedBlockId = blocks[blocks.length - 1].id;
        }
        // Replace pages with a single flow; your repaginator will split them.
        this.documentEngine.document.pages = [{ id: 'page1', blocks: linear }];
        inserted = true;
      }
    }

    if (!inserted) {
      const all = this.documentEngine.getAllBlocks();
      this.documentEngine.document.pages = [{ id: 'page1', blocks: [...blocks, ...all] }];
      // Remember the last inserted block for cursor positioning
      if (blocks.length > 0) {
        lastInsertedBlockId = blocks[blocks.length - 1].id;
      }
    }

    // Render the document first to update the DOM
    this.renderDocument(editorElement);
    
    // Store the last inserted block ID for cursor positioning after pagination
    this._lastInsertedBlockId = lastInsertedBlockId;
    
    // Don't paginate here - let the Editor handle pagination
    // The Editor will call schedulePaginate after the paste operation
  }

  renderDocument(editorElement) {
    editorElement.innerHTML = this.documentEngine.toHTML();
  }

  getLastInsertedBlockId() {
    return this._lastInsertedBlockId;
  }

  clearLastInsertedBlockId() {
    this._lastInsertedBlockId = null;
  }
}

export class BlockContentExtractor {
  static extractContentFromElement(element, blockType) {
    switch (blockType) {
      case BLOCK_TYPES.LIST:
        return Array.from(element.children).map(li => li.innerHTML);
      case BLOCK_TYPES.TABLE:
        return this.extractTableContent(element);
      default:
        return element.innerHTML;
    }
  }

  static extractTableContent(tableElement) {
    const headers = [];
    const rows = [];
    const meta = { cell: [] };

    const thead = tableElement.querySelector('thead');
    if (thead) {
      const tr = thead.querySelector('tr');
      if (tr) {
        const ths = Array.from(tr.children);
        headers.push(...ths.map(th => th.innerHTML));
        meta.cell.push(ths.map(th => ({
          th: true,
          align: th.getAttribute('align') || th.style?.textAlign || null,
          valign: th.getAttribute('valign') || th.style?.verticalAlign || null,
          colspan: parseInt(th.getAttribute('colspan') || '1', 10),
          rowspan: parseInt(th.getAttribute('rowspan') || '1', 10),
          style: th.getAttribute('style') || null
        })));
      }
    }

    const tbody = tableElement.querySelector('tbody') || tableElement;
    tbody.querySelectorAll('tr').forEach(tr => {
      const cells = Array.from(tr.children);
      rows.push(cells.map(td => td.innerHTML));
      meta.cell.push(cells.map(td => ({
        th: td.tagName.toLowerCase() === 'th',
        align: td.getAttribute('align') || td.style?.textAlign || null,
        valign: td.getAttribute('valign') || td.style?.verticalAlign || null,
        colspan: parseInt(td.getAttribute('colspan') || '1', 10),
        rowspan: parseInt(td.getAttribute('rowspan') || '1', 10),
        style: td.getAttribute('style') || null
      })));
    });

    const caption = tableElement.querySelector('caption')?.textContent?.trim();
    return { headers, rows, meta: { ...meta, caption } };
  }
}

export default PasteHandler;
