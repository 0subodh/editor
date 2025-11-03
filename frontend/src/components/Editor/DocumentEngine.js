// =======================
// DOCUMENT ENGINE + LAYOUT (Google-Docs-like)
// =======================

import React from 'react';

// Block type definitions (unchanged)
export const BLOCK_TYPES = {
  PARAGRAPH: 'paragraph',
  HEADING: 'heading',
  LIST: 'list',
  IMAGE: 'image',
  TABLE: 'table',
  QUOTE: 'quote',
  CODE: 'code',
  DIVIDER: 'divider'
};

// List type definitions (unchanged)
export const LIST_TYPES = {
  BULLET: 'bullet',
  NUMBERED: 'numbered',
  CHECKLIST: 'checklist'
};

// Heading levels (unchanged)
export const HEADING_LEVELS = {
  H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6
};

// =======================
// DOCUMENT STRUCTURE
// =======================

export class DocumentEngine {
  constructor() {
    this.document = {
      id: null,
      pages: [{ id: 'page1', blocks: [] }]
    };
    this.currentPageIndex = 0;

    // --- NEW: pagination env ---
    this._layout = {
      usableHeightPx: 0,
      sandbox: null,
      // copy CSS from your real .page-content for accurate wraps
      baseStyle: null
    };
  }

  // Initialize document with ID
  initializeDocument(docId) {
    this.document.id = docId;
    if (this.document.pages[0].blocks.length === 0) {
      this.addBlock(this.createBlock(BLOCK_TYPES.PARAGRAPH, ''));
    }
  }

  // NEW: configure paginator from a real content area (your .page-content element)
  configureLayoutFromElement(contentEl) {
    if (!contentEl) return;
    const rect = contentEl.getBoundingClientRect();
    this._layout.usableHeightPx = Math.ceil(rect.height);

    const cs = getComputedStyle(contentEl);
    this._layout.baseStyle = {
      font: cs.font,
      lineHeight: cs.lineHeight,
      width: cs.width,
      padding: cs.padding,
      boxSizing: cs.boxSizing
    };

    // Calculate pre-break margin for early break detection using computed styles
    const lh = parseFloat(cs.lineHeight) || Math.ceil(parseFloat(cs.fontSize || '12') * 1.2);
    const lineHeightPx = Math.ceil(lh);
    this._layout.preBreakMarginPx = Math.max(lineHeightPx, Math.ceil(1.5 * lineHeightPx));

    // Log the usable height for debugging
    console.log(`DocumentEngine configured with usable height: ${this._layout.usableHeightPx}px, pre-break margin: ${this._layout.preBreakMarginPx}px`);
    console.log(`Content element height: ${rect.height}px, scrollHeight: ${contentEl.scrollHeight}px`);
    console.log(`All block types will now respect the same boundary (cutline = remaining - pre-margin - 2px safety)`);

    if (!this._layout.sandbox) {
      const s = document.createElement('div');
      s.style.position = 'absolute';
      s.style.left = '-99999px';
      s.style.top = '0';
      s.style.visibility = 'hidden';
      s.style.contain = 'layout paint';
      document.body.appendChild(s);
      this._layout.sandbox = s;
    }

    // keep sandbox synced with content area width & typography
    const s = this._layout.sandbox;
    s.style.width = this._layout.baseStyle.width || '800px';
    s.style.font = this._layout.baseStyle.font || 'Arial, sans-serif';
    s.style.lineHeight = this._layout.baseStyle.lineHeight || '1.15';
    s.style.whiteSpace = 'normal';
    s.style.boxSizing = this._layout.baseStyle.boxSizing || 'border-box';
    s.style.padding = this._layout.baseStyle.padding || '0';
  }

  // Get current page
  getCurrentPage() {
    return this.document.pages[this.currentPageIndex];
  }

  // Create a new block
  createBlock(type, content = '', metadata = {}) {
    return {
      id: this.generateBlockId(),
      type,
      content,
      metadata: {
        createdAt: new Date().toISOString(),
        ...metadata
      }
    };
  }

  // Create an image block with proper structure
  createImageBlock(src, width, height, alt = '') {
    const imageData = { src, width, height, alt };
    return {
      id: this.generateBlockId(),
      type: BLOCK_TYPES.IMAGE,
      content: JSON.stringify(imageData),
      metadata: {
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    };
  }

  // Generate unique block ID
  generateBlockId() {
    return `block_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  // Add block to current page
  addBlock(block, position = -1) {
    const page = this.getCurrentPage();
    if (position === -1) {
      page.blocks.push(block);
    } else {
      page.blocks.splice(position, 0, block);
    }
    return block;
  }

  // Remove block
  removeBlock(blockId) {
    const page = this.getCurrentPage();
    const blockIndex = page.blocks.findIndex(block => block.id === blockId);
    if (blockIndex !== -1) {
      page.blocks.splice(blockIndex, 1);
    }
  }

  // Update block content
  updateBlock(blockId, updates) {
    const page = this.getCurrentPage();
    const block = page.blocks.find(block => block.id === blockId);
    if (block) {
      Object.assign(block, updates);
      block.metadata.updatedAt = new Date().toISOString();
    }
  }

  // Get block by ID
  getBlock(blockId) {
    const page = this.getCurrentPage();
    return page.blocks.find(block => block.id === blockId);
  }

  // Get all blocks
  getAllBlocks() {
    // flatten all pages to one list (order preserved)
    return this.document.pages.flatMap(p => p.blocks);
  }

  // Convert document to HTML for rendering
  toHTML() {
    return this.getAllBlocks().map(block => this.blockToHTML(block)).join('');
  }

  // Convert single block to HTML
  blockToHTML(block) {
    switch (block.type) {
      case BLOCK_TYPES.PARAGRAPH:
        return `<p data-block-id="${block.id}">${block.content}</p>`;
      
      case BLOCK_TYPES.HEADING:
        const level = block.metadata.level || 1;
        return `<h${level} data-block-id="${block.id}">${block.content}</h${level}>`;
      
      case BLOCK_TYPES.LIST:
        const listType = block.metadata.listType || LIST_TYPES.BULLET;
        const tag = listType === LIST_TYPES.NUMBERED ? 'ol' : 'ul';
        const className = listType === LIST_TYPES.NUMBERED ? 'custom-numbered-list' : '';
        const items = block.content.map(item => `<li>${item}</li>`).join('');
        return `<${tag} class="${className}" data-block-id="${block.id}">${items}</${tag}>`;
      
      case BLOCK_TYPES.QUOTE:
        return `<blockquote data-block-id="${block.id}">${block.content}</blockquote>`;
      
      case BLOCK_TYPES.CODE:
        return `<pre data-block-id="${block.id}"><code>${block.content}</code></pre>`;
      
      case BLOCK_TYPES.DIVIDER:
        return `<hr data-block-id="${block.id}">`;
      
      case BLOCK_TYPES.IMAGE:
        return this.imageToHTML(block);
      
      case BLOCK_TYPES.TABLE:
        return this.tableToHTML(block);
      
      default:
        return `<p data-block-id="${block.id}">${block.content}</p>`;
    }
  }

  // Enhanced image to HTML conversion
  imageToHTML(block) {
    let imageData;
    try {
      imageData = JSON.parse(block.content || '{}');
    } catch (e) {
      // Fallback for old format - check if it's HTML
      if (block.content && block.content.startsWith('<img')) {
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = block.content;
        const imgEl = tempDiv.querySelector('img');
        imageData = {
          src: imgEl?.src || '',
          width: imgEl?.width || imgEl?.getAttribute('width') || 0,
          height: imgEl?.height || imgEl?.getAttribute('height') || 0,
          alt: imgEl?.alt || ''
        };
      } else {
        // Fallback for very old format
        imageData = { src: block.content, alt: block.metadata?.alt || '' };
      }
    }
    
    const { src, width, height, alt } = imageData;
    const title = block.metadata?.title || '';
    const widthAttr = width ? `width="${width}"` : '';
    const heightAttr = height ? `height="${height}"` : '';
    
    let className = 'editor-image';
    if (block.metadata?.loading) className += ' loading';
    if (block.metadata?.error) className += ' error';
    
    if (block.metadata?.error) {
      return `<div class="image-error" data-block-id="${block.id}">
        <span>Image failed to load: ${block.metadata.error}</span>
      </div>`;
    }
    
    return `<figure data-block-id="${block.id}" data-type="image" contenteditable="false" class="img-block">
      <img src="${src}" 
           alt="${alt || ''}" 
           title="${title}" 
           class="${className}"
           ${widthAttr} ${heightAttr}
           draggable="false"/>
      <span class="img-resize-handle" data-resize="se"></span>
    </figure>`;
  }

  // Convert table block to HTML
  tableToHTML(block) {
    const { rows = [], headers = [] } = block.content || { rows: [], headers: [] };
    let html = `<table data-block-id="${block.id}">`;
    
    if (headers.length) {
      html += '<thead><tr>' + headers.map(h => `<th>${h}</th>`).join('') + '</tr></thead>';
    }
    html += '<tbody>';
    rows.forEach(row => {
      html += '<tr>' + row.map(cell => `<td>${cell}</td>`).join('') + '</tr>';
    });
    html += '</tbody></table>';
    
    return html;
  }

  // =======================
  // GOOGLE-DOCS-LIKE PAGINATION (NEW)
  // =======================

  // public: call this after any edit/paste; pass a real .page-content element
  repaginate(editorContentEl) {
    if (!editorContentEl) return;
    console.log('DocumentEngine.repaginate called');
    this.configureLayoutFromElement(editorContentEl);

    const all = this.getAllBlocks();
    console.log(`Repaginating ${all.length} blocks`);
    const pages = this._layoutBlocksIntoPages(all);
    console.log(`Created ${pages.length} pages`);

    this.document.pages = pages.map((p, i) => ({
      id: `page-${i + 1}`,
      blocks: p.blocks
    }));
    this.currentPageIndex = 0;
  }

  // --- core layout: split/fill page then continue with strict height enforcement ---
  _layoutBlocksIntoPages(blocks) {
    const pages = [];
    let cur = { blocks: [] };
    let remaining = this._layout.usableHeightPx;
    const pre = this._layout.preBreakMarginPx || 0;

    // bottom margin of the last block already on the page (for collapse with next's top)
    let prevBottomMargin = 0;

    const newPage = () => {
      pages.push(cur);
      cur = { blocks: [] };
      remaining = this._layout.usableHeightPx;
      prevBottomMargin = 0;
    };

    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];

      // measure with margins using improved measurement system
      const m = this._measureWithMargins(b);
      // additional vertical space if we place this block after the previous one:
      const headCost = Math.max(prevBottomMargin, m.mt);    // collapsed top/bottom margin
      const need = m.box + headCost;                         // box + collapsed head; bottom margin carries over
      
      // Ensure we have enough space for the entire block
      if (need > remaining && m.total > this._layout.usableHeightPx) {
        // Block is too tall for any page, force split or move to next page
        if (this._isSplittable(b)) {
          // Will be handled by splitting logic below
        } else {
          // Unsplittable block too tall - create new page
          newPage();
          i--;
          continue;
        }
      }

      // Headings (keep-with-next): don't leave them stranded
      const keepWithNext = b.type === BLOCK_TYPES.HEADING;

      // Use margin-aware cutline to prevent content underflow
      // Early-break margin and safety buffer
      const SAFETY = 2;
      
      // Margin-aware cutline so we split a bit early
      const cutline = Math.max(0, remaining - pre - SAFETY);
      const canPlaceWhole = need <= cutline;
      
      if (canPlaceWhole) {
        cur.blocks.push(b);
        remaining -= need;
        prevBottomMargin = m.mb;
        continue;
      }

      // Try splitting with space that remains *for the box only*
      if (this._isSplittable(b)) {
        // ALL block types use the same cutline to ensure consistent boundaries
        const spaceForBox = Math.max(0, cutline - headCost);
        const parts = this._splitToFit(b, spaceForBox); // takes "box-only" budget

        if (parts.first) {
          if (keepWithNext) { // move whole heading to next page
            newPage();
            i--; // retry same block on new page
            continue;
          }
          // place the first part
          cur.blocks.push(parts.first);
          // after placing first part we consumed all remaining height on this page
          newPage();
          // continue with the remainder across pages
          let rest = parts.rest;
          while (rest) {
            const rr = this._measureWithMargins(rest);
            const rrNeed = rr.box + Math.max(prevBottomMargin, rr.mt);
            if (rrNeed <= remaining) {
              cur.blocks.push(rest);
              remaining -= rrNeed;
              prevBottomMargin = rr.mb;
              rest = null;
            } else {
              const boxBudget = Math.max(0, remaining - Math.max(prevBottomMargin, rr.mt));
              const more = this._splitToFit(rest, boxBudget);
              if (!more.first) { newPage(); rest = more.rest; continue; }
              cur.blocks.push(more.first);
              newPage();
              rest = more.rest;
            }
          }
          continue;
        }

        // couldn't split => check if it fits within the cutline
        if (!parts.first) {
          // If it fits within the cutline, just place it.
          if (need <= cutline) {
            cur.blocks.push(b);
            remaining -= need;
            prevBottomMargin = m.mb;
            continue;
          }
        }
        
        // couldn't split => new page
        newPage();
        i--;
        continue;
      }

      // unsplittable and doesn't fit => next page
      newPage();
      i--;
    }

    pages.push(cur);
    return pages;
  }

  _isSplittable(block) {
    return (
      block.type === BLOCK_TYPES.PARAGRAPH ||
      block.type === BLOCK_TYPES.QUOTE ||
      block.type === BLOCK_TYPES.LIST ||
      block.type === BLOCK_TYPES.CODE ||
      block.type === BLOCK_TYPES.TABLE
    );
  }

  // --- measurement (offscreen sandbox) ---
  _measure(block) {
    const s = this._layout.sandbox;
    if (!s) return 0;
    s.innerHTML = '';
    const el = this._renderBlockForMeasure(block);
    el.setAttribute('contenteditable', 'false');
    s.appendChild(el);
    return Math.ceil(el.getBoundingClientRect().height);
  }

  // include margins in measurement and return collapse-aware pieces with strict height enforcement
  _measureWithMargins(block) {
    const s = this._layout.sandbox;
    s.innerHTML = '';
    const el = this._renderBlockForMeasure(block);
    el.setAttribute('contenteditable', 'false');
    s.appendChild(el);

    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const mt = parseFloat(cs.marginTop) || 0;
    const mb = parseFloat(cs.marginBottom) || 0;

    // Ensure measurements are accurate and consistent
    const boxHeight = Math.ceil(rect.height);
    const totalHeight = boxHeight + mt + mb;

    return {
      box: boxHeight,              // content + padding + border (no margins)
      mt: Math.ceil(mt),           // top margin
      mb: Math.ceil(mb),           // bottom margin
      total: totalHeight           // total height including margins
    };
  }

  _renderBlockForMeasure(block) {
    switch (block.type) {
      case BLOCK_TYPES.HEADING: {
        const level = block.metadata.level || 1;
        const el = document.createElement(`h${level}`);
        el.innerHTML = block.content || '';
        return el;
      }
      case BLOCK_TYPES.LIST: {
        const el = document.createElement(
          block.metadata.listType === LIST_TYPES.NUMBERED ? 'ol' : 'ul'
        );
        if (block.metadata.listType === LIST_TYPES.NUMBERED) el.className = 'custom-numbered-list';
        (block.content || []).forEach(item => {
          const li = document.createElement('li');
          li.innerHTML = item;
          el.appendChild(li);
        });
        return el;
      }
      case BLOCK_TYPES.QUOTE: {
        const el = document.createElement('blockquote');
        el.innerHTML = block.content || '';
        return el;
      }
      case BLOCK_TYPES.CODE: {
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.innerHTML = block.content || '';
        pre.appendChild(code);
        return pre;
      }
      case BLOCK_TYPES.DIVIDER:
        return document.createElement('hr');
      case BLOCK_TYPES.IMAGE: {
        let imageData;
        try {
          imageData = JSON.parse(block.content || '{}');
        } catch {
          // Fallback for old format - check if it's HTML
          if (block.content && block.content.startsWith('<img')) {
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = block.content;
            const imgEl = tempDiv.querySelector('img');
            imageData = {
              src: imgEl?.src || '',
              width: imgEl?.width || imgEl?.getAttribute('width') || 0,
              height: imgEl?.height || imgEl?.getAttribute('height') || 0,
              alt: imgEl?.alt || ''
            };
          } else {
            // Fallback for very old format
            imageData = { src: block.content, alt: block.metadata?.alt || '' };
          }
        }
        
        const { src, width, height, alt } = imageData;
        
        const fig = document.createElement('figure');
        fig.className = 'img-block';
        fig.setAttribute('data-block-id', block.id);
        fig.setAttribute('data-type', 'image');
        fig.setAttribute('contenteditable', 'false');
        
        const img = document.createElement('img');
        img.src = src;
        img.alt = alt || '';
        img.title = block.metadata?.title || '';
        img.draggable = false;
        if (width) img.width = width;
        if (height) img.height = height;
        
        const handle = document.createElement('span');
        handle.className = 'img-resize-handle';
        handle.setAttribute('data-resize', 'se');
        
        fig.appendChild(img);
        fig.appendChild(handle);
        
        return fig;
      }
      case BLOCK_TYPES.TABLE: {
        const el = document.createElement('table');

        // Mirror page CSS for accurate measurement
        el.style.width = '100%';
        el.style.borderCollapse = 'collapse';
        el.style.tableLayout = 'fixed';

        const styleCell = (cell) => {
          cell.style.padding = '0.8em';
          cell.style.borderBottom = '1px solid #dee2e6';
          cell.style.verticalAlign = 'top';
        };

        const { headers = [], rows = [] } = block.content || { headers: [], rows: [] };
        if (headers.length) {
          const thead = document.createElement('thead');
          const tr = document.createElement('tr');
          headers.forEach(h => { 
            const th = document.createElement('th'); 
            th.innerHTML = h; 
            styleCell(th);
            tr.appendChild(th); 
          });
          thead.appendChild(tr);
          el.appendChild(thead);
        }
        const tbody = document.createElement('tbody');
        rows.forEach(r => {
          const tr = document.createElement('tr');
          r.forEach(c => { 
            const td = document.createElement('td'); 
            td.innerHTML = c; 
            styleCell(td);
            tr.appendChild(td); 
          });
          tbody.appendChild(tr);
        });
        el.appendChild(tbody);
        return el;
      }
      case BLOCK_TYPES.PARAGRAPH:
      default: {
        const p = document.createElement('p');
        p.innerHTML = block.content || '';
        return p;
      }
    }
  }

  // --- splitters ---
  _splitToFit(block, boxBudget /* pixels available for the element's box only */) {
    switch (block.type) {
      case BLOCK_TYPES.PARAGRAPH:
      case BLOCK_TYPES.QUOTE:
        return this._splitParagraph(block, boxBudget);
      case BLOCK_TYPES.CODE:
        return this._splitCode(block, boxBudget);
      case BLOCK_TYPES.LIST:
        return this._splitList(block, boxBudget);
      case BLOCK_TYPES.TABLE:
        return this._splitTable(block, boxBudget);
      default:
        return { first: null, rest: block };
    }
  }

  _approxLineHeight(el) {
    const cs = getComputedStyle(el);
    const px = v => (v === 'normal' ? NaN : parseFloat(v));
    const lh = px(cs.lineHeight);
    return !isNaN(lh) ? lh : Math.max(12, 1.2 * parseFloat(cs.fontSize || '12'));
  }

  _splitParagraph(block, boxBudget) {
    const s = this._layout.sandbox;
    s.innerHTML = '';
    const full = this._renderBlockForMeasure(block);
    const first = full.cloneNode(true);
    const rest = full.cloneNode(true);
    rest.innerHTML = '';
    s.appendChild(first);

    const fits = () => first.getBoundingClientRect().height <= boxBudget;
    if (fits()) return { first: block, rest: null };
    if (boxBudget <= 0) return { first: null, rest: block };

    // move tokens from end of 'first' to start of 'rest' (prefer sentence boundaries)
    const moveRun = (node, toRest) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || '';
        if (!text.trim()) return false;
        const tokens = text.match(/[^.!?]+[.!?]|\S+\s*|./g) || [text];
        let moved = '';
        while (!fits() && tokens.length) {
          moved = (tokens.pop() || '') + moved;
          node.textContent = tokens.join('');
          toRest.textContent = moved + toRest.textContent;
        }
        return !!moved;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        for (let i = node.childNodes.length - 1; i >= 0 && !fits(); i--) {
          const child = node.childNodes[i];
          let mirror = toRest.firstChild && toRest.firstChild.nodeName === node.nodeName
            ? toRest.firstChild
            : toRest.insertBefore(node.cloneNode(false), toRest.firstChild);
          moveRun(child, mirror);
        }
        return true;
      }
      return false;
    };
    moveRun(first, rest);

    // widow/orphan: ensure at least ~1.5 lines on the first page if possible (less conservative)
    const lineH = this._approxLineHeight(first);
    if (first.getBoundingClientRect().height < 1.5 * lineH && rest.textContent) {
      const t = rest.textContent;
      const sentence = (t.match(/^[^.!?]+[.!?]\s*/)?.[0]) || (t.split(/\s+/)[0] + ' ');
      rest.textContent = t.slice(sentence.length);
      first.appendChild(document.createTextNode(sentence));
    }

    const firstBlock = { ...block, id: block.id + '_p1', content: first.innerHTML, metadata: { ...block.metadata, continuedTo: block.id + '_p2' } };
    const restBlock  = rest.textContent
      ? { ...block, id: block.id + '_p2', content: rest.innerHTML, metadata: { ...block.metadata, continuedFrom: block.id + '_p1' } }
      : null;

    return { first: firstBlock, rest: restBlock };
  }

  _splitCode(block, boxBudget) {
    const html = block.content || '';
    const lines = html.split(/<br\s*\/?>|\n/);
    const s = this._layout.sandbox;
    s.innerHTML = '';
    const probe = this._renderBlockForMeasure({ ...block, content: '' });
    s.appendChild(probe);
    const code = probe.tagName.toLowerCase() === 'pre' ? probe.querySelector('code') : probe;

    const taken = [];
    for (let i = 0; i < lines.length; i++) {
      code.innerHTML = [...taken, lines[i]].join('<br>');
      if (probe.getBoundingClientRect().height <= boxBudget) taken.push(lines[i]);
      else break;
    }
    if (!taken.length) return { first: null, rest: block };

    const firstBlock = { ...block, id: block.id + '_p1', content: taken.join('<br>'), metadata: { ...block.metadata, continuedTo: block.id + '_p2' } };
    const rest = lines.slice(taken.length).join('<br>');
    const restBlock = rest
      ? { ...block, id: block.id + '_p2', content: rest, metadata: { ...block.metadata, continuedFrom: block.id + '_p1' } }
      : null;

    return { first: firstBlock, rest: restBlock };
  }

  _splitList(block, boxBudget) {
    const items = Array.isArray(block.content) ? block.content : [];
    if (!items.length) return { first: null, rest: null };

    const s = this._layout.sandbox;
    s.innerHTML = '';
    const probe = this._renderBlockForMeasure({ ...block, content: [] });
    s.appendChild(probe);

    const taken = [];
    for (let i = 0; i < items.length; i++) {
      const li = document.createElement('li');
      li.innerHTML = items[i];
      probe.appendChild(li);
      if (probe.getBoundingClientRect().height <= boxBudget) taken.push(items[i]);
      else { probe.removeChild(li); break; }
    }
    if (!taken.length) return { first: null, rest: block };

    const firstBlock = { ...block, id: block.id + '_p1', content: taken, metadata: { ...block.metadata, continuedTo: block.id + '_p2' } };
    const restItems = items.slice(taken.length);
    const restBlock = restItems.length
      ? { ...block, id: block.id + '_p2', content: restItems, metadata: { ...block.metadata, continuedFrom: block.id + '_p1' } }
      : null;

    return { first: firstBlock, rest: restBlock };
  }

  _splitTable(block, boxBudget) {
    const { headers = [], rows = [] } = block.content || { headers: [], rows: [] };
    console.log(`Splitting table with ${rows.length} rows, boxBudget: ${boxBudget}px`);
    
    const s = this._layout.sandbox;
    s.innerHTML = '';
    const probe = this._renderBlockForMeasure({ ...block, content: { headers, rows: [] } });
    s.appendChild(probe);
    const tbody = probe.querySelector('tbody') || probe;

    // Add safety buffer to prevent underflow
    const safety = 2;
    const budget = Math.max(0, boxBudget - safety);
    console.log(`Table split budget with safety: ${budget}px (original: ${boxBudget}px)`);

    const taken = [];
    let lastFittingRow = -1;
    
    // Try to fit as many complete rows as possible
    for (let i = 0; i < rows.length; i++) {
      const tr = document.createElement('tr');
      rows[i].forEach(c => { const td = document.createElement('td'); td.innerHTML = c; tr.appendChild(td); });
      tbody.appendChild(tr);
      
      const currentHeight = probe.getBoundingClientRect().height;
      if (currentHeight <= budget) {
        taken.push(rows[i]);
        lastFittingRow = i;
      } else {
        tbody.removeChild(tr);
        break;
      }
    }
    
    // If no full row fits, don't force it: move the entire next row to the next page
    console.log(`Table split result: ${taken.length} rows fit, ${rows.length - taken.length} rows remaining`);
    
    if (!taken.length) return { first: null, rest: block };

    const firstBlock = {
      ...block,
      id: block.id + '_p1',
      content: { headers, rows: taken },
      metadata: { ...block.metadata, continuedTo: block.id + '_p2' }
    };
    const restRows = rows.slice(taken.length);
    const restBlock = restRows.length
      ? {
          ...block,
          id: block.id + '_p2',
          content: { headers, rows: restRows },
          metadata: { ...block.metadata, continuedFrom: block.id + '_p1' }
        }
      : null;

    return { first: firstBlock, rest: restBlock };
  }
}

// Paste handling has been moved to PasteHandler.js component

// =======================
// CONTENT CHANGE HANDLER
// =======================

export class ContentChangeHandler {
  constructor(documentEngine) {
    this.documentEngine = documentEngine;
    this.debounceTimer = null;
  }

  // Handle content changes
  handleContentChange(editorElement, callback) {
    // Clear previous timer
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    // Debounce the update
    this.debounceTimer = setTimeout(() => {
      this.syncDOMToBlocks(editorElement);
      // >>> NEW: after syncing, repaginate
      this.documentEngine.repaginate(editorElement);
      if (callback) callback();
    }, 200);
  }

  // Sync DOM changes back to blocks
  syncDOMToBlocks(editorElement) {
    // Find ALL page contents when a container is passed
    const root = editorElement?.closest?.('.document-renderer') || document;
    const contents = Array.from(
      (root.querySelectorAll?.('.page .page-content')) || [editorElement]
    );
    const domEls = contents.flatMap(pc => Array.from(pc.querySelectorAll('[data-block-id]')));
    const domIds = domEls.map(el => el.dataset.blockId);

    // flatten to a single page while syncing
    const page = { blocks: this.documentEngine.getAllBlocks() };
    let blocks = page.blocks;

    // create engine blocks for unknown DOM ids
    domEls.forEach(el => {
      const id = el.dataset.blockId;
      if (!blocks.find(b => b.id === id)) {
        const tag = el.tagName.toLowerCase();
        const type = tag.startsWith('h') ? 'heading'
          : tag === 'blockquote' ? 'quote'
          : tag === 'pre' ? 'code'
          : tag === 'ol' || tag === 'ul' ? 'list'
          : tag === 'table' ? 'table'
          : tag === 'figure' ? 'image'
          : 'paragraph';
        const newB = this.documentEngine.createBlock(type, '');
        newB.id = id;
        blocks.push(newB);
      }
    });

    if (domIds.length === 0) {
      this.documentEngine.document.pages = [{ id: 'page1', blocks: [this.documentEngine.createBlock('paragraph', '')] }];
      return;
    }

    // remove blocks that no longer exist
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (!domIds.includes(blocks[i].id)) blocks.splice(i, 1);
    }

    // reorder
    blocks = domIds.map(id => blocks.find(b => b.id === id)).filter(Boolean);

    // update contents
    domEls.forEach(el => {
      const id = el.dataset.blockId;
      const block = blocks.find(b => b.id === id);
      if (!block) return;
      const next = this.extractContentFromElement(el, block.type);
      if (JSON.stringify(next) !== JSON.stringify(block.content)) {
        block.content = next;
        block.metadata.updatedAt = new Date().toISOString();
      }
    });

    this.documentEngine.document.pages = [{ id: 'page1', blocks }];
  }

  // Extract content from DOM element based on block type
  extractContentFromElement(element, blockType) {
    switch (blockType) {
      case BLOCK_TYPES.LIST:
        const items = Array.from(element.children).map(li => this.preserveInlineFormatting(li));
        return items;
      
      case BLOCK_TYPES.TABLE:
        // Table content extraction would be more complex
        return this.extractTableContent(element);
      
      case BLOCK_TYPES.IMAGE:
        // Extract image data from figure element
        const img = element.querySelector('img');
        if (img) {
          const imageData = {
            src: img.src || '',
            width: img.width || img.getAttribute('width') || 0,
            height: img.height || img.getAttribute('height') || 0,
            alt: img.alt || ''
          };
          return JSON.stringify(imageData);
        }
        return '{}';
      
      default:
        return this.preserveInlineFormatting(element); // preserve formatting
    }
  }

  // Preserve inline formatting (bold, italic, etc.) from HTML elements
  preserveInlineFormatting(element) {
    if (!element || !element.innerHTML) return element.textContent || '';
    
    // Get the innerHTML to preserve formatting
    let html = element.innerHTML;
    
    // Clean up any data attributes that might interfere
    html = html.replace(/\s*data-[^=]*="[^"]*"/g, '');
    
    return html;
  }

  // Extract table content from DOM
  extractTableContent(tableElement) {
    const headers = [];
    const rows = [];
    const thead = tableElement.querySelector('thead');
    if (thead) {
      const headerRow = thead.querySelector('tr');
      if (headerRow) headers.push(...Array.from(headerRow.children).map(th => this.preserveInlineFormatting(th)));
    } else {
      // headerless table but first row is th => treat as headers
      const firstRow = tableElement.querySelector('tr');
      if (firstRow && Array.from(firstRow.children).every(c => c.tagName.toLowerCase() === 'th')) {
        headers.push(...Array.from(firstRow.children).map(th => this.preserveInlineFormatting(th)));
      }
    }
    const tbody = tableElement.querySelector('tbody') || tableElement;
    const rowElements = tbody.querySelectorAll('tr');
    rowElements.forEach(row => {
      const cells = Array.from(row.children).map(cell => this.preserveInlineFormatting(cell));
      if (cells.length) rows.push(cells);
    });
    return { headers, rows };
  }
}

// =======================
// UTILITY FUNCTIONS
// =======================

export const DocumentUtils = {
  // Convert blocks to plain text
  blocksToText(blocks) {
    return blocks.map(block => {
      switch (block.type) {
        case BLOCK_TYPES.HEADING:
          const level = block.metadata.level || 1;
          return '#'.repeat(level) + ' ' + block.content;
        case BLOCK_TYPES.LIST:
          return block.content.map(item => `• ${item}`).join('\n');
        case BLOCK_TYPES.QUOTE:
          return `> ${block.content}`;
        default:
          return block.content;
      }
    }).join('\n\n');
  },

  // Get word count for document
  getWordCount(blocks) {
    return blocks.reduce((count, block) => {
      if (typeof block.content === 'string') {
        return count + block.content.split(/\s+/).filter(word => word.length > 0).length;
      } else if (Array.isArray(block.content)) {
        return count + block.content.join(' ').split(/\s+/).filter(word => word.length > 0).length;
      }
      return count;
    }, 0);
  },

  // Search blocks by content
  searchBlocks(blocks, query) {
    const results = [];
    blocks.forEach(block => {
      const content = typeof block.content === 'string' ? 
        block.content : 
        Array.isArray(block.content) ? block.content.join(' ') : '';
      
      if (content.toLowerCase().includes(query.toLowerCase())) {
        results.push(block);
      }
    });
    return results;
  }
};