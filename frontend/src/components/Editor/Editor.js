import React, { useEffect, useRef, useState, useCallback } from "react";
import { useParams } from "react-router-dom";
import axios from 'axios';
import { socket } from "../../utils/SocketProvider";
import { Form, Button } from "react-bootstrap";
import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap-icons/font/bootstrap-icons.css";
import './../../styles/Editor/Editor.css';
import { useAuth } from '../../utils/authService';
import { Toolbar } from "./collaboration/Toolbar";
import useTableOfContents from "./collaboration/TOC";
import DocumentSubmit from "./collaboration/DocumentSubmit";
import HeaderFooterManager from "./HeaderFooterManager";

// Import the document engine
import { 
  DocumentEngine, 
  ContentChangeHandler,
  DocumentUtils,
  BLOCK_TYPES 
} from './DocumentEngine';
import { PasteHandler, HTMLToBlocksParser } from './PasteHandler';
import ImagePasteHandler from './ImagePasteHandler';

const Editor = () => {
  const { docId } = useParams();
  const editorRef = useRef(null);
  const [paperSize, setPaperSize] = useState("A4");
  const [isTyping, setIsTyping] = useState(false);
  const [orientation, setOrientation] = useState('portrait');
  const [users, setUsers] = useState(null);
  const [departments, setDepartments] = useState(null);
  const [documentData, setDocumentData] = useState(null);
  const { user } = useAuth();
  const userName = user?.email || "Anonymous";
  const [cursors, setCursors] = useState({});
  const [submitDocumentModalVisible, setSubmitDocumentModalVisible] = useState(false);
  const [documentLoaded, setDocumentLoaded] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(200);
  const { updateTOC, TOCComponent } = useTableOfContents(editorRef, sidebarWidth, setSidebarWidth);

  // Pagination state
  const pagesContainerRef = useRef(null);
  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const paginationTimeoutRef = useRef(null);

  // Re-entrancy guards for pagination
  const isPaginatingRef = useRef(false);
  const paginateQueuedRef = useRef(false);
  
  // Guard programmatic re-renders from firing change handler
  const isProgrammaticChangeRef = useRef(false);

  // Document Engine instances
  const documentEngineRef = useRef(new DocumentEngine());
  const pasteHandlerRef = useRef(null);
  const contentChangeHandlerRef = useRef(null);
  const imagePasteHandlerRef = useRef(null);

  // Initialize document engine handlers
  useEffect(() => {
    const documentEngine = documentEngineRef.current;
    pasteHandlerRef.current = new PasteHandler(documentEngine);
    contentChangeHandlerRef.current = new ContentChangeHandler(documentEngine);
  }, []);

  // Initialize image paste handler after pagesContainerRef is available
  useEffect(() => {
    if (pagesContainerRef.current) {
      const documentEngine = documentEngineRef.current;
      imagePasteHandlerRef.current = new ImagePasteHandler(documentEngine, pagesContainerRef);
      
      // Set callbacks for image handler
      imagePasteHandlerRef.current.setCallbacks({
        schedulePaginate: () => schedulePaginate(),
        syncAndNotify: () => handleTextChange()
      });
      
      // Migrate any old HTML format image blocks to new JSON format
      imagePasteHandlerRef.current.migrateOldImageBlocks();
    }
  }, [pagesContainerRef.current]);

  // Layout metrics utility function (moved up to avoid hoisting issues)
  const getLayoutMetrics = useCallback(() => {
    // A4 page dimensions in mm and px (96 DPI)
    const baseWidthMm = 210;
    const baseHeightMm = 297;
    const isLandscape = orientation === 'landscape';
    const pageWidthMm = isLandscape ? baseHeightMm : baseWidthMm;
    const pageHeightMm = isLandscape ? baseWidthMm : baseHeightMm;
    const mmToPx = 3.7795275591; // 1mm = 3.7795275591px at 96 DPI
    
    const pageWidthPx = Math.ceil(pageWidthMm * mmToPx);
    const pageHeightPx = Math.ceil(pageHeightMm * mmToPx);
    
    // Header and footer heights from actual CSS values
    const headerMm = 15; // --doc-header: 15mm (from CSS variables)
    const footerMm = 12; // --doc-footer: 12mm (from CSS variables)
    const headerPx = Math.ceil(headerMm * mmToPx);
    const footerPx = Math.ceil(footerMm * mmToPx);
    
    // Content padding (2cm = 20mm each side = 40mm total vertical)
    const contentPaddingVerticalMm = 40; // 2cm top + 2cm bottom
    const contentPaddingPx = Math.ceil(contentPaddingVerticalMm * mmToPx);
    
    // Calculate content height
    const contentHeightPx = pageHeightPx - headerPx - footerPx - contentPaddingPx;
    
    // Line height for body text (11pt font with 1.15 line-height)
    const fontSizePx = 11 * 1.333; // 11pt = 14.67px
    const lineHeightPx = Math.ceil(fontSizePx * 1.15);
    
    // Pre-break margin (1.5 lines minimum)
    const preBreakMarginPx = Math.max(lineHeightPx, Math.ceil(1.5 * lineHeightPx));
    
    return {
      pageWidthPx,
      pageHeightPx,
      headerPx,
      footerPx,
      contentHeightPx,
      lineHeightPx,
      preBreakMarginPx
    };
  }, [orientation]);

  // Apply orientation change to DOM and reflow when state updates
  useEffect(() => {
    const pages = pagesContainerRef.current?.querySelectorAll?.('.page') || [];
    pages.forEach(p => {
      p.classList.remove('portrait', 'landscape');
      p.classList.add(orientation);
    });
    // Recompute sizes and paginate after orientation change
    sizeAllPages();
    schedulePaginate();
  }, [orientation]);

  // Caret detection utility
  const getCaretClientRect = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const r = sel.getRangeAt(0).cloneRange();
    r.collapse(false);
    const rects = r.getClientRects();
    return rects.length ? rects[rects.length - 1] : r.getBoundingClientRect();
  }, []);

  // Early break detection for text content
  const checkEarlyBreak = useCallback((contentEl) => {
    const metrics = getLayoutMetrics();
    const contentRect = contentEl.getBoundingClientRect();
    const contentBottom = contentRect.top + metrics.contentHeightPx;
    const preBreakMargin = metrics.preBreakMarginPx;
    
    // Check if caret is too close to bottom
    const caretRect = getCaretClientRect();
    if (caretRect) {
      const nextLineBottom = caretRect.bottom + metrics.lineHeightPx;
      if (nextLineBottom > contentBottom - preBreakMargin) {
        return true;
      }
    }
    
    // Check if any block is too close to bottom
    const blocks = contentEl.querySelectorAll('[data-block-id]');
    for (const block of blocks) {
      const blockRect = block.getBoundingClientRect();
      if (blockRect.bottom > contentBottom - preBreakMargin) {
        return true;
      }
    }
    
    return false;
  }, [getCaretClientRect, getLayoutMetrics]);

  // Table row fit check
  const fitsOnPage = useCallback((elem, contentBottom, preBreak) => {
    const { bottom } = elem.getBoundingClientRect();
    return bottom <= contentBottom - preBreak;
  }, []);

  // Selection preservation helpers - defined early to avoid hoisting issues
  const saveSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    let el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const blockEl = el?.closest?.('[data-block-id]');
    if (!blockEl) return null;

    // compute char offset within the block
    const pre = document.createRange();
    pre.selectNodeContents(blockEl);
    pre.setEnd(range.startContainer, range.startOffset);
    const offset = pre.toString().length;

    return { blockId: blockEl.dataset.blockId, offset };
  }, []);

  const restoreSelection = useCallback((saved) => {
    if (!saved) return;
    const el = pagesContainerRef.current?.querySelector(`[data-block-id="${saved.blockId}"]`);
    if (!el) return;
    
    // Improved selection restoration with better error handling
    try {
      let remaining = saved.offset;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      let node = walker.nextNode();
      
      // Find the correct text node and position
      while (node && remaining > node.textContent.length) {
        remaining -= node.textContent.length;
        node = walker.nextNode();
      }
      
      const r = document.createRange();
      if (node && remaining <= node.textContent.length) {
        // Ensure offset is within bounds
        const safeOffset = Math.min(remaining, node.textContent.length);
        r.setStart(node, safeOffset);
      } else {
        // Fallback to end of element
        r.setStart(el, el.childNodes.length);
      }
      r.collapse(true);
      
      const s = window.getSelection();
      if (s) {
        s.removeAllRanges();
        s.addRange(r);
      }
    } catch (error) {
      // If restoration fails, place cursor at end of block
      console.warn('Selection restoration failed:', error);
      const r = document.createRange();
      r.setStart(el, el.childNodes.length);
      r.collapse(true);
      const s = window.getSelection();
      if (s) {
        s.removeAllRanges();
        s.addRange(r);
      }
    }
  }, []);

  // Pagination helper functions
  
  // Size the page-content to a fixed usable height with strict limits
  const sizePageContent = (pageEl) => {
    if (!pageEl) return;
    const content = pageEl.querySelector('.page-content');
    if (!content) return;

    // Force a layout read so getComputedStyle/offsetHeight are valid
    pageEl.getBoundingClientRect();

    const max = getContentHeight(pageEl); // Calculate available content height
    content.style.boxSizing = 'border-box';
    content.style.height = `${max}px`;
    content.style.maxHeight = `${max}px`;
    content.style.overflow = 'hidden'; // Critical: prevent any content overflow
    content.style.position = 'relative'; // Ensure proper positioning
    
    // Remove the visual indicator - no more yellow warning banner
    content.classList.remove('content-overflow');
  };

  // Resize all pages (call on mount, after zoom/paperSize change, on window resize)
  const sizeAllPages = () => {
    const pages = pagesContainerRef.current?.querySelectorAll?.('.page') || [];
    pages.forEach(sizePageContent);
  };

  // Validate that all pages respect height limits (without visual warnings)
  const validatePageHeights = () => {
    const pages = pagesContainerRef.current?.querySelectorAll?.('.page') || [];
    let hasOverflow = false;
    
    pages.forEach((page, index) => {
      const content = page.querySelector('.page-content');
      if (content && content.scrollHeight > content.clientHeight) {
        console.warn(`Page ${index + 1} has content overflow: ${content.scrollHeight}px > ${content.clientHeight}px`);
        hasOverflow = true;
        // Remove any existing warning class - no more yellow banner
        content.classList.remove('content-overflow');
      } else if (content) {
        content.classList.remove('content-overflow');
        
        // Log space utilization for debugging
        const utilization = (content.scrollHeight / content.clientHeight * 100).toFixed(1);
        console.log(`Page ${index + 1} space utilization: ${utilization}% (${content.scrollHeight}px / ${content.clientHeight}px)`);
      }
      });
      
      // If overflow detected and not currently paginating, trigger immediate repagination
      if (hasOverflow && !isPaginatingRef.current) {
        console.log('Overflow detected, triggering immediate repagination');
        setTimeout(() => schedulePaginate(), 0);
      }
      
      return !hasOverflow;
  };

  // Block-aware pagination system using DocumentEngine's splitting capabilities
  const schedulePaginate = useCallback(() => {
    if (isPaginatingRef.current) { 
      paginateQueuedRef.current = true; 
      return; 
    }

    // Save caret before we redraw pages
    const savedSel = saveSelection();
    isPaginatingRef.current = true;

    requestAnimationFrame(() => {
      const container = pagesContainerRef.current;
      if (!container) { 
        isPaginatingRef.current = false; 
        return; 
      }

      // Ensure there is one page and size it with the new CSS
      const firstPage = ensureOnePage();
      const firstContent = firstPage.querySelector('.page-content');
      sizeAllPages(); // recalc usable height

      // 1) Sync DOM -> blocks (no debounce) from ALL pages
      if (contentChangeHandlerRef.current?.syncDOMToBlocks) {
        const allContents = Array.from(pagesContainerRef.current?.querySelectorAll('.page .page-content') || []);
        // Build a temporary container with concatenated blocks (keeps order)
        const tmp = document.createElement('div');
        allContents.forEach(pc => {
          // clone only contenteditable children (your blocks)
          Array.from(pc.querySelectorAll('[data-block-id]')).forEach(node => tmp.appendChild(node.cloneNode(true)));
        });
        contentChangeHandlerRef.current.syncDOMToBlocks(tmp);
      }

      // 2) Check for early break before pagination
      if (checkEarlyBreak(firstContent)) {
        console.log('Early break detected, forcing pagination');
        // Force immediate pagination
      }

      // 3) Run the block-aware paginator (splits paragraphs/lists/tables/code)
      const engine = documentEngineRef.current;
      engine.configureLayoutFromElement(firstContent);
      engine.repaginate(firstContent);

      // 3) Render the paginated blocks back into fixed-height pages with strict limits
      clearPages();
      engine.document.pages.forEach((pg, i) => {
        const pageEl = createPage(i + 1);
        const pc = pageEl.querySelector('.page-content');
        pc.innerHTML = pg.blocks.map(b => engine.blockToHTML(b)).join('');
        
        // Ensure content fits within the strict height limits
        sizePageContent(pageEl);
        
        // Double-check that content doesn't exceed available space
        if (pc.scrollHeight > pc.clientHeight) {
          console.warn(`Page ${i + 1} content exceeds available space. Height: ${pc.scrollHeight}px, Available: ${pc.clientHeight}px`);
        }
        
        pagesContainerRef.current.appendChild(pageEl);
      });

      // 4) Renumber + state
      const finalPages = Array.from(container.querySelectorAll('.page'));
      finalPages.forEach((p, i) => p.dataset.pageIndex = `Page ${i + 1} of ${finalPages.length}`);
      setPageCount(finalPages.length);

      // 5) Update current page indicator based on selection or scroll position
      const sel = document.getSelection();
      let currentPageIndex = 0; // Default to first page
      
      if (sel && sel.anchorNode) {
        const owning = sel.anchorNode.parentElement?.closest('.page');
        if (owning) {
          const idx = finalPages.indexOf(owning);
          currentPageIndex = Math.max(0, idx);
        }
      } else {
        // Fallback: Find the page that's most visible in the viewport
        const container = pagesContainerRef.current;
        if (container) {
          const containerRect = container.getBoundingClientRect();
          const containerCenter = containerRect.top + containerRect.height / 2;
          
          let bestPage = finalPages[0];
          let bestDistance = Infinity;
          
          finalPages.forEach((page, index) => {
            const pageRect = page.getBoundingClientRect();
            const pageCenter = pageRect.top + pageRect.height / 2;
            const distance = Math.abs(pageCenter - containerCenter);
            
            if (distance < bestDistance) {
              bestDistance = distance;
              bestPage = page;
              currentPageIndex = index;
            }
          });
        }
      }
      
      setCurrentPage(currentPageIndex + 1);

      // 6) Validate page heights and show warnings for any overflow
      validatePageHeights();

      // 7) Restore selection (if the block still exists)
      isPaginatingRef.current = false;
      restoreSelection(savedSel);

      if (paginateQueuedRef.current) { 
        paginateQueuedRef.current = false; 
        schedulePaginate(); 
      }
    });
  }, [saveSelection, restoreSelection, checkEarlyBreak]);

  // Always reset to a single page before rendering from the engine
  const renderFreshFromEngine = useCallback((opts = {}) => {
    const {
      restoreSelection: shouldRestore = true,
      deferPaginate = false,
      savedSelection = null,
    } = opts;

    if (!pagesContainerRef.current) return;
    const saved = shouldRestore
      ? (savedSelection || saveSelection())
      : null;

    isProgrammaticChangeRef.current = true;
    clearPages();
    const firstPage = ensureOnePage();
    const firstContent = firstPage.querySelector('.page-content');
    firstContent.innerHTML = documentEngineRef.current.toHTML();
    sizePageContent(firstPage);
    if (!deferPaginate) {
      schedulePaginate();
    }
    requestAnimationFrame(() => { 
      isProgrammaticChangeRef.current = false;
      if (shouldRestore) restoreSelection(saved);
    });
  }, [schedulePaginate, saveSelection, restoreSelection]);

  // Replace the whole createPage function with this:
  const createPage = (index) => {
    const page = document.createElement("div");
    page.className = `page ${paperSize.toLowerCase()} ${orientation}`;
    page.dataset.pageIndex = `Page ${index} of ${index}`;

    const header = document.createElement("div");
    header.className = "page-header";
    header.contentEditable = "false";
    header.setAttribute("data-label", "Header");
    header.innerHTML = ""; // Header content will be injected by HeaderFooterManager

    const content = document.createElement("div");
    content.className = "page-content";
    content.contentEditable = "true";
    content.setAttribute("data-page", index);

    const footer = document.createElement("div");
    footer.className = "page-footer";
    footer.contentEditable = "false";
    footer.setAttribute("data-label", "Footer");

    // Provide a stable editable "left" region (mirrored across pages)
    const left = document.createElement("div");
    left.className = "footer-left";
    left.contentEditable = "false"; // Will be made editable by HeaderFooterManager
    // Footer text will be injected by HeaderFooterManager
    footer.appendChild(left);

    // Provide a stable page-number target on the right
    const right = document.createElement("div");
    right.className = "footer-right";
    right.innerHTML = 'Page <span data-page-num></span>';
    footer.appendChild(right);

    page.appendChild(header);
    page.appendChild(content);
    page.appendChild(footer);

    // Ensure page-content is sized/limited as your existing code expects
    sizePageContent(page);

    return page;
  };

  const getContentHeight = (page) => {
    const metrics = getLayoutMetrics();
    return metrics.contentHeightPx;
  };

  const clearPages = () => {
    const container = pagesContainerRef.current;
    if (!container) return;
    container.innerHTML = "";
  };

  const ensureOnePage = () => {
    const container = pagesContainerRef.current;
    if (!container) return null;
    let p = container.querySelector(".page");
    if (!p) {
      p = createPage(1);
      container.appendChild(p);
    }
    // Ensure the orientation class matches current state
    p.classList.remove('portrait', 'landscape');
    p.classList.add(orientation);
    sizePageContent(p); // ensure sized if CSS/zoom changed
    return p;
  };


  // Debounced pagination to prevent excessive calls
  const debouncedPaginate = useCallback(() => {
    if (paginationTimeoutRef.current) {
      clearTimeout(paginationTimeoutRef.current);
    }
    paginationTimeoutRef.current = setTimeout(() => {
      schedulePaginate();
    }, 100); // 100ms delay
  }, [schedulePaginate]);

  // Select all across all pages
  const selectAllAcrossPages = useCallback(() => {
    const root = pagesContainerRef.current || editorRef.current;
    if (!root) return;

    // Only select user content inside .page-content, skip header/footer
    const blocks = root.querySelectorAll('.page-content [data-block-id]');
    if (blocks.length === 0) return;

    const first = blocks[0];
    const last = blocks[blocks.length - 1];

    // get deepest text nodes for precise range
    const firstTextNode = (n) => {
      let node = n;
      while (node && node.firstChild) node = node.firstChild;
      return node;
    };
    const lastTextNode = (n) => {
      let node = n;
      while (node && node.lastChild) node = node.lastChild;
      return node;
    };

    const startNode = firstTextNode(first) || first;
    const endNode = lastTextNode(last) || last;

    const range = document.createRange();
    range.setStart(startNode, 0);
    const endOffset = endNode.nodeType === Node.TEXT_NODE
      ? endNode.textContent.length
      : (endNode.childNodes?.length || 0);
    range.setEnd(endNode, endOffset);

    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }, []);

  // Put caret inside the given element
  const placeCaretAtStart = (el) => {
    const r = document.createRange();
    r.setStart(el, 0);
    r.collapse(true);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  };

  // Where should we paste? Always a .page-content
  const getActivePageContent = useCallback(() => {
    const root = pagesContainerRef.current;
    if (!root) return null;

    const sel = window.getSelection();
    const node = sel && sel.rangeCount
      ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)
      : null;

    // If selection is already inside a .page-content, use it
    const inContent = node?.closest?.('.page-content');
    if (inContent) return inContent;

    // Otherwise fall back to first .page-content and place caret there
    const first = root.querySelector('.page .page-content');
    if (first) placeCaretAtStart(first);
    return first;
  }, []);

  // Page utilities for empty page deletion
  const getPages = () => {
    const container = pagesContainerRef.current;
    if (!container) return [];
    return Array.from(container.querySelectorAll?.('.page') || []);
  };

  const renumberPages = () => {
    const pages = getPages();
    pages.forEach((p, i) => (p.dataset.pageIndex = `Page ${i + 1} of ${pages.length}`));
    setPageCount(pages.length);
  };

  const placeCaretAtEnd = (el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  };

  const isPageEmpty = (pageEl) => {
    const content = pageEl?.querySelector?.('.page-content');
    if (!content) return false;
    
    const blocks = Array.from(content.querySelectorAll?.('[data-block-id]') || []);
    if (blocks.length === 0) return (content.textContent || '').trim().length === 0;
    
    // If there's only one block and it's empty, treat as empty
    if (blocks.length === 1) {
      const only = blocks[0];
      return (only.textContent || '').trim().length === 0;
    }
    
    return false;
  };

  const isCaretAtStartOf = (containerEl) => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0).cloneRange();

    const before = document.createRange();
    before.selectNodeContents(containerEl);
    before.setEnd(range.startContainer, range.startOffset);

    return before.toString().trim().length === 0;
  };

  // Initialize document
  useEffect(() => {
    if (docId) {
      documentEngineRef.current.initializeDocument(docId);
    }
  }, [docId]);

  // Set editorRef to point to pagesContainerRef for compatibility
  useEffect(() => {
    editorRef.current = pagesContainerRef.current;
  }, []);

  // Cleanup pagination timeout on unmount
  useEffect(() => {
    return () => {
      if (paginationTimeoutRef.current) {
        clearTimeout(paginationTimeoutRef.current);
      }
    };
  }, []);

  // Re-run sizing on window resize
  useEffect(() => {
    const onResize = () => {
      sizeAllPages();
      schedulePaginate();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [schedulePaginate]);

  // Update current page on scroll
  useEffect(() => {
    const updateCurrentPageOnScroll = () => {
      const container = pagesContainerRef.current;
      if (!container) return;
      
      const pages = Array.from(container.querySelectorAll('.page'));
      if (pages.length === 0) return;
      
      const containerRect = container.getBoundingClientRect();
      const containerCenter = containerRect.top + containerRect.height / 2;
      
      let bestPageIndex = 0;
      let bestDistance = Infinity;
      
      pages.forEach((page, index) => {
        const pageRect = page.getBoundingClientRect();
        const pageCenter = pageRect.top + pageRect.height / 2;
        const distance = Math.abs(pageCenter - containerCenter);
        
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPageIndex = index;
        }
      });
      
      setCurrentPage(bestPageIndex + 1);
    };

    const container = pagesContainerRef.current;
    if (container) {
      container.addEventListener('scroll', updateCurrentPageOnScroll);
      return () => container.removeEventListener('scroll', updateCurrentPageOnScroll);
    }
  }, []);

  // Re-run sizing when paper size changes
  useEffect(() => {
    sizeAllPages();
    schedulePaginate();
  }, [paperSize, schedulePaginate]);

  // Normalize unknown nodes (belt-and-suspenders) - works with all pages
  const normalizeUnknownNodes = useCallback(() => {
    const root = pagesContainerRef.current;
    if (!root) return;
    const pcs = root.querySelectorAll?.('.page-content') || [];
    pcs.forEach(pc => {
      Array.from(pc.childNodes).forEach(n => {
        if (n.nodeType === 1 && !n.hasAttribute('data-block-id')) {
          const text = n.textContent ?? '';
          const b = documentEngineRef.current.createBlock(BLOCK_TYPES.PARAGRAPH, text);
          // Don't add to document engine here - let handleTextChange handle it
          n.replaceWith(...(new DOMParser().parseFromString(documentEngineRef.current.blockToHTML(b), 'text/html').body.childNodes));
        }
      });
    });
  }, []);

  // Enhanced text change handler with document engine
  const handleTextChange = useCallback((event) => {
    if (isProgrammaticChangeRef.current) return;  // ignore our own renders
    
    // Ignore input events from header/footer elements
    if (event && event.target) {
      const isInHeader = event.target.closest?.('.page-header');
      const isInFooter = event.target.closest?.('.page-footer');
      if (isInHeader || isInFooter) {
        return; // Skip processing for header/footer input
      }
    }
    
    if (pagesContainerRef.current && documentLoaded) {
      setIsTyping(true);
      normalizeUnknownNodes(); // <-- add this
      
      // Get ALL page content for proper synchronization
      const allPages = pagesContainerRef.current.querySelectorAll('.page .page-content');
      if (allPages.length === 0) return;
      
      // Sync content from all pages, not just the first one
      const syncAllPages = () => {
        // Collect all blocks from all pages in order
        const allBlocks = [];
        allPages.forEach((pageContent, pageIndex) => {
          const domEls = Array.from(pageContent.querySelectorAll('[data-block-id]'));
          const pageBlocks = domEls.map(el => {
            const id = el.dataset.blockId;
            const tag = el.tagName.toLowerCase();
            const type = tag.startsWith('h') ? 'heading'
              : tag === 'blockquote' ? 'quote'
              : tag === 'pre' ? 'code'
              : tag === 'ol' || tag === 'ul' ? 'list'
              : tag === 'table' ? 'table'
              : 'paragraph';
            
            // Extract content based on type
            let content = '';
            if (type === 'list') {
              content = Array.from(el.children).map(li => li.innerHTML);
            } else if (type === 'table') {
              // Handle table content extraction
              const headers = [];
              const rows = [];
              const thead = el.querySelector('thead');
              if (thead) {
                const headerRow = thead.querySelector('tr');
                if (headerRow) headers.push(...Array.from(headerRow.children).map(th => th.innerHTML));
              }
              const tbody = el.querySelector('tbody') || el;
              tbody.querySelectorAll('tr').forEach(row => {
                const cells = Array.from(row.children).map(cell => cell.innerHTML);
                if (cells.length) rows.push(cells);
              });
              content = { headers, rows };
            } else {
              content = el.innerHTML;
            }
            
            return {
              id,
              type,
              content,
              metadata: {
                createdAt: new Date().toISOString(),
                pageIndex
              }
            };
          });
          allBlocks.push(...pageBlocks);
        });
        
        // Update document engine with all blocks from all pages
        documentEngineRef.current.document.pages = [{ id: 'page1', blocks: allBlocks }];
        
        // Get the structured content from document engine
        const blocks = documentEngineRef.current.getAllBlocks();
        const htmlContent = documentEngineRef.current.toHTML();
        
        // Emit structured data to the server
        socket.emit("textChange", { 
          docId, 
          content: htmlContent,
          blocks: blocks // Send structured data too
        });
        
        // Backup content to localStorage to prevent loss on refresh
        try {
          localStorage.setItem(`doc_backup_${docId}`, JSON.stringify({
            content: htmlContent,
            blocks: blocks,
            timestamp: Date.now()
          }));
        } catch (e) {
          console.warn('Failed to backup document to localStorage:', e);
        }
        
        console.log(blocks);

        // Update TOC
        updateTOC();
        
        // Reset typing state
        const typingTimer = setTimeout(() => setIsTyping(false), 500);
        return () => clearTimeout(typingTimer);
      };
      
      // Use content change handler to sync DOM to blocks from ALL pages
      contentChangeHandlerRef.current.handleContentChange(
        pagesContainerRef.current, // Pass the container that has ALL pages
        syncAllPages
      );
    }
  }, [docId, documentLoaded, updateTOC, normalizeUnknownNodes]);

  // Enhanced paste handler
const handlePaste = useCallback(async (event) => {
  // Ignore paste events from header/footer elements
  const isInHeader = event.target?.closest?.('.page-header');
  const isInFooter = event.target?.closest?.('.page-footer');
  if (isInHeader || isInFooter) {
    return; // Skip processing for header/footer paste
  }
  
  // Stop the browser from doing a native paste (prevents double insertion)
  event.preventDefault();

  // Get the current page content where the cursor is located
  const selection = window.getSelection();
  let targetContent = null;
  
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    const startContainer = range.startContainer;
    const pageContent = startContainer.closest?.('.page-content');
    if (pageContent) {
      targetContent = pageContent;
    }
  }
  
  // Fallback to active page or first page
  if (!targetContent) {
    targetContent = getActivePageContent() || ensureOnePage()?.querySelector('.page-content');
  }
  
  if (!targetContent) return;

  // Try image pasting first
  if (imagePasteHandlerRef.current) {
    const imageHandled = await imagePasteHandlerRef.current.handleImagePaste(event, targetContent);
    if (imageHandled) {
      // Use requestAnimationFrame to ensure DOM is updated before pagination
      requestAnimationFrame(() => {
        // Sync content changes first
        handleTextChange();
        
        // Then trigger pagination after a short delay to ensure content is synced
        setTimeout(() => {
          schedulePaginate();
        }, 10);
      });
      return;
    }
  }

  // Fall back to regular paste handler
  if (!pasteHandlerRef.current) return;

  // Check for early break before pasting
  if (checkEarlyBreak(targetContent)) {
    console.log('Early break detected before paste, forcing pagination');
    schedulePaginate();
  }

  // Hand the event + the *target content area* to your paste handler
  await pasteHandlerRef.current.handlePaste(event, targetContent);

  // Use requestAnimationFrame to ensure DOM is updated before pagination
  requestAnimationFrame(() => {
    // Sync content changes first
    handleTextChange();
    
    // Then trigger pagination after a short delay to ensure content is synced
    setTimeout(() => {
      console.log('Paste operation: triggering pagination after content sync');
      schedulePaginate();
    }, 10);
  });
}, [getActivePageContent, handleTextChange, checkEarlyBreak, schedulePaginate]);


  // Enhanced Enter key handling that works across all pages
  const handleEnter = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);

    // Find the current block element
    let el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const blockEl = el?.closest?.('[data-block-id]');
    if (!blockEl) return;

    const blockId = blockEl.dataset.blockId;
    
    // Find the block in the document engine (search all pages)
    let block = null;
    const allBlocks = documentEngineRef.current.getAllBlocks();
    block = allBlocks.find(b => b.id === blockId);
    
    if (!block) return;

    // Only handle text blocks; let lists/tables use native behavior
    const textTypes = new Set([BLOCK_TYPES.PARAGRAPH, BLOCK_TYPES.HEADING, BLOCK_TYPES.QUOTE, BLOCK_TYPES.CODE]);
    if (!textTypes.has(block.type)) return;

    // Calculate cursor position within the block
    const fullText = blockEl.textContent ?? '';
    const prefixRange = document.createRange();
    prefixRange.selectNodeContents(blockEl);
    prefixRange.setEnd(range.startContainer, range.startOffset);
    const cursorPosition = prefixRange.toString().length;

    const leftText = fullText.slice(0, cursorPosition);
    const rightText = fullText.slice(cursorPosition);

    // Create new block for the right part
    const newBlock = documentEngineRef.current.createBlock(BLOCK_TYPES.PARAGRAPH, rightText);
    
    // Update current block with left part
    documentEngineRef.current.updateBlock(blockId, { content: leftText });
    
    // Keep the existing page structure and just add the new block
    // Find which page the current block is on
    const currentPage = documentEngineRef.current.document.pages.find(page => 
      page.blocks.some(b => b.id === blockId)
    );
    
    if (currentPage) {
      // Find the index of the current block within its page
      const pageBlockIndex = currentPage.blocks.findIndex(b => b.id === blockId);
      if (pageBlockIndex !== -1) {
        // Insert the new block after the current one in the same page
        currentPage.blocks.splice(pageBlockIndex + 1, 0, newBlock);
      }
    }

    // Simple DOM manipulation - just insert the new element directly
    const newEl = document.createElement('p');
    newEl.setAttribute('data-block-id', newBlock.id);
    newEl.textContent = rightText;
    newEl.contentEditable = 'true';
    
    // Insert the new element after the current one
    blockEl.parentElement.insertBefore(newEl, blockEl.nextSibling);
    
    // Update the current block's content in DOM
    blockEl.textContent = leftText;

    // Position cursor at start of new block immediately
    const newRange = document.createRange();
    newRange.setStart(newEl, 0);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);

    // Trigger text change and pagination after a short delay
    setTimeout(() => {
      handleTextChange();
      // Use schedulePaginate instead of debouncedPaginate for immediate pagination
      schedulePaginate();
    }, 50);
  }, [handleTextChange, schedulePaginate]);

  // Handle beforeinput to catch any native paste attempts and Enter
  const handleBeforeInput = useCallback((e) => {
    // Ignore input events from header/footer elements
    const isInHeader = e.target?.closest?.('.page-header');
    const isInFooter = e.target?.closest?.('.page-footer');
    if (isInHeader || isInFooter) {
      return; // Skip processing for header/footer input
    }
    
    const sel = window.getSelection();
    const anchorEl = sel?.anchorNode?.nodeType === 1 ? sel.anchorNode : sel?.anchorNode?.parentElement;
    const blockEl = anchorEl?.closest?.('[data-block-id]');
    const blockId = blockEl?.dataset?.blockId;
    const block = blockId ? documentEngineRef.current.getBlock(blockId) : null;
    const inContent = anchorEl?.closest?.('.page-content');

    // For any text/paragraph input outside content, redirect caret and stop the event
    if (!inContent && (e.inputType === 'insertText' || e.inputType === 'insertParagraph')) {
      e.preventDefault();
      const first = pagesContainerRef.current?.querySelector('.page .page-content');
      if (first) {
        const r = document.createRange();
        r.setStart(first, 0);
        r.collapse(true);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
      }
      return;
    }

    if (e.inputType === 'insertFromPaste') {
      e.preventDefault();
      // Delegate to the same paste logic
      handlePaste(e);
      return;
    }

    if (e.inputType === 'insertParagraph') {
      const sel = window.getSelection();
      const anchorEl = sel?.anchorNode?.nodeType === 1 ? sel.anchorNode : sel?.anchorNode?.parentElement;
      const blockEl = anchorEl?.closest?.('[data-block-id]');
      const blockId = blockEl?.dataset?.blockId;
      const block = blockId ? documentEngineRef.current.getBlock(blockId) : null;
      const textTypes = new Set([BLOCK_TYPES.PARAGRAPH, BLOCK_TYPES.HEADING, BLOCK_TYPES.QUOTE, BLOCK_TYPES.CODE]);
      if (block && textTypes.has(block.type)) {
        e.preventDefault();
        handleEnter();
      } else {
        // native enter for lists/tables; then sync+paginate
        setTimeout(() => { handleTextChange(); schedulePaginate(); }, 0);
      }
      return;
    }

    if (e.inputType === 'insertLineBreak') {
      e.preventDefault();
      // Insert a newline inside the current block (Shift+Enter)
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode('\n'));
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      debouncedPaginate();
    }
  }, [handlePaste, handleEnter, debouncedPaginate]);

  // Force caret into content area on clicks and update current page
  useEffect(() => {
    const root = pagesContainerRef.current;
    if (!root) return;

    const handlePageClick = (e) => {
      const page = e.target.closest?.('.page');
      if (!page) return;

      // Update current page based on clicked page
      const pages = Array.from(root.querySelectorAll('.page'));
      const pageIndex = pages.indexOf(page);
      if (pageIndex !== -1) {
        setCurrentPage(pageIndex + 1);
      }

      const isInContent = e.target.closest?.('.page-content');
      const isInHeader = e.target.closest?.('.page-header');
      const isInFooter = e.target.closest?.('.page-footer');
      
      // Don't redirect focus if clicking in header/footer or if already in content
      if (isInContent || isInHeader || isInFooter) return;

      const content = page.querySelector('.page-content');
      if (!content) return;

      // place caret at start/end depending on click vertical position
      const rect = content.getBoundingClientRect();
      const atEnd = e.clientY > (rect.top + rect.height / 2);
      const range = document.createRange();
      range.setStart(content, atEnd ? content.childNodes.length : 0);
      range.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    };

    root.addEventListener('mouseup', handlePageClick);
    return () => root.removeEventListener('mouseup', handlePageClick);
  }, []);

  // Load document with enhanced parsing
  useEffect(() => {
    const loadDocument = async () => {
      try {
        // Fetch document data
        const docResponse = await axios.get(`/api/documents/${docId}`);
        const docData = docResponse.data;
        setDocumentData(docData);

        const usersResponse = await axios.get(`/api/org_members/${user.id}`);
        setUsers(usersResponse.data);
        
        const deptResponse = await axios.get(`/api/departments/${user.orgId}`);
        setDepartments(deptResponse.data);

        socket.emit("joinDocument", { docId, userId: socket.id, userName });

        socket.on("loadDocument", ({ content, blocks }) => {
          if (pagesContainerRef.current) {
            const documentEngine = documentEngineRef.current;
            
            // Check for localStorage backup if server content is empty
            let hasContent = false;
            let backupData = null;
            
            if ((!blocks || blocks.length === 0) && (!content || (typeof content === 'string' && (content.trim() === '{}' || content.trim() === '')))) {
              try {
                const backup = localStorage.getItem(`doc_backup_${docId}`);
                if (backup) {
                  backupData = JSON.parse(backup);
                  // Only use backup if it's recent (within 1 hour)
                  if (Date.now() - backupData.timestamp < 3600000) {
                    console.log('Loading document from localStorage backup');
                    hasContent = true;
                  }
                }
              } catch (e) {
                console.warn('Failed to load backup from localStorage:', e);
              }
            }
            
            // If we have structured blocks, use them
            if (blocks && blocks.length > 0) {
              hasContent = true;
              // Clear existing blocks
              documentEngine.document.pages = [{ id: 'page1', blocks: [] }];
              
              // Add blocks from server
              blocks.forEach(block => {
                documentEngine.addBlock(block);
              });
            } else if (typeof content === 'string' && content.trim() !== '{}' && content.trim() !== '') {
              hasContent = true;
              // Parse existing HTML
              const parser = new HTMLToBlocksParser(documentEngine);
              const parsedBlocks = parser.parseHTML(content);
              
              // Clear existing blocks and add parsed ones
              documentEngine.document.pages = [{ id: 'page1', blocks: [] }];
              parsedBlocks.forEach(block => {
                documentEngine.addBlock(block);
              });
            } else if (backupData && hasContent) {
              // Use backup data
              if (backupData.blocks && backupData.blocks.length > 0) {
                documentEngine.document.pages = [{ id: 'page1', blocks: [] }];
                backupData.blocks.forEach(block => {
                  documentEngine.addBlock(block);
                });
              } else if (backupData.content) {
                const parser = new HTMLToBlocksParser(documentEngine);
                const parsedBlocks = parser.parseHTML(backupData.content);
                documentEngine.document.pages = [{ id: 'page1', blocks: [] }];
                parsedBlocks.forEach(block => {
                  documentEngine.addBlock(block);
                });
              }
            }
            
            // If still no content, add initial paragraph
            if (!hasContent) {
              documentEngine.document.pages = [{ id: 'page1', blocks: [] }];
              documentEngine.addBlock(
                documentEngine.createBlock(BLOCK_TYPES.PARAGRAPH, '')
              );
            }

            // Render into the first page-content
            clearPages();
            const firstPage = ensureOnePage();
            const firstContent = firstPage.querySelector(".page-content");
            firstContent.innerHTML = documentEngine.toHTML();
            
            // Configure layout and paginate using the new system
            if (documentEngine.configureLayoutFromElement && documentEngine.repaginate) {
              documentEngine.configureLayoutFromElement(firstContent);
              documentEngine.repaginate(firstContent);
              
              // Update the DOM with the paginated content
              const pages = documentEngine.document.pages;
              clearPages();
              
              pages.forEach((page, index) => {
                const pageEl = createPage(index + 1);
                const pageContent = pageEl.querySelector('.page-content');
                pageContent.innerHTML = page.blocks.map(block => documentEngine.blockToHTML(block)).join('');
                pagesContainerRef.current.appendChild(pageEl);
              });
            } else {
              // Fallback to old pagination method
              setTimeout(schedulePaginate, 0);
            }
            
            updateTOC();
            setDocumentLoaded(true);
          }
        });
      } catch (error) {
        console.error('Error loading document:', error);
      }
    };

    loadDocument();

    return () => {
      socket.off("loadDocument");
    };
  }, [docId, user.id, user.orgId, userName, updateTOC]);

  // -------- image event listeners --------
  useEffect(() => {
    if (!imagePasteHandlerRef.current) return;
    
    const cleanup = imagePasteHandlerRef.current.setupImageEventListeners();
    return cleanup;
  }, []);

  // Handle document updates from other users
  useEffect(() => {
    const handleUpdateDocument = ({ content, blocks }) => {
      const ae = document.activeElement;
      const editing = !!ae?.closest?.('.page-content');
      if (pagesContainerRef.current && !editing) {
        const documentEngine = documentEngineRef.current;
        
        // Update with structured blocks if available
        if (blocks && blocks.length > 0) {
          documentEngine.getCurrentPage().blocks = [];
          blocks.forEach(block => {
            documentEngine.addBlock(block);
          });
        } else if (content && typeof content === 'string') {
          // Fallback to HTML parsing
          const parser = new HTMLToBlocksParser(documentEngine);
          const parsedBlocks = parser.parseHTML(content);
          
          documentEngine.getCurrentPage().blocks = [];
          parsedBlocks.forEach(block => {
            documentEngine.addBlock(block);
          });
        }

        // Update the first page content using new pagination
        const firstPage = pagesContainerRef.current?.querySelector('.page .page-content');
        if (firstPage && documentEngine.configureLayoutFromElement && documentEngine.repaginate) {
          documentEngine.configureLayoutFromElement(firstPage);
          documentEngine.repaginate(firstPage);
          
          // Update the DOM with the paginated content
          const pages = documentEngine.document.pages;
          clearPages();
          
          pages.forEach((page, index) => {
            const pageEl = createPage(index + 1);
            const pageContent = pageEl.querySelector('.page-content');
            pageContent.innerHTML = page.blocks.map(block => documentEngine.blockToHTML(block)).join('');
            pagesContainerRef.current.appendChild(pageEl);
          });
        } else {
          // Fallback to old pagination method
          renderFreshFromEngine();
        }
        
        updateTOC();
      }
    };

    socket.on("updateDocument", handleUpdateDocument);

    return () => {
      socket.off("updateDocument", handleUpdateDocument);
    };
  }, [updateTOC, renderFreshFromEngine]);

  // Enhanced keyboard handler with block-aware operations
  const handleKeyDown = useCallback((event) => {
    // Ignore keyboard events from header/footer elements
    const isInHeader = event.target?.closest?.('.page-header');
    const isInFooter = event.target?.closest?.('.page-footer');
    if (isInHeader || isInFooter) {
      return; // Skip processing for header/footer input
    }
    
    // Handle image deletion first
    if (imagePasteHandlerRef.current) {
      const imageDeleted = imagePasteHandlerRef.current.handleImageDeletion(event);
      if (imageDeleted) return;
    }
    
    // Handle ArrowDown with early break detection
    if (event.key === 'ArrowDown') {
      // Let the default behavior happen first, then check for pagination
      setTimeout(() => {
        // Get the current page content where the cursor is located
        const selection = window.getSelection();
        let currentContent = null;
        
        if (selection && selection.rangeCount > 0) {
          const range = selection.getRangeAt(0);
          const startContainer = range.startContainer;
          const pageContent = startContainer.closest?.('.page-content');
          if (pageContent) {
            currentContent = pageContent;
          }
        }
        
        // Fallback to first page if we can't determine current page
        if (!currentContent) {
          currentContent = pagesContainerRef.current?.querySelector('.page .page-content');
        }
        
        if (currentContent && checkEarlyBreak(currentContent)) {
          console.log('ArrowDown triggered early break, forcing pagination');
          schedulePaginate();
        }
      }, 0);
    }

    // Handle Enter key as backup if beforeinput doesn't work
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleEnter();
      return;
    }

    // Global Select All across all pages
    if ((event.ctrlKey || event.metaKey) && (event.key === 'a' || event.key === 'A')) {
      event.preventDefault();
      selectAllAcrossPages();
      return;
    }

    // Delete blank page when caret at page start (Google Docs behavior)
    if (event.key === 'Backspace' || event.key === 'Delete') {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;

      // If there is a selection (Ctrl+A), handle deletion across all pages
      if (!sel.isCollapsed) {
        event.preventDefault();
        
        // Get all selected content across all pages
        const range = sel.getRangeAt(0);
        const selectedContent = range.cloneContents();
        
        // Find all blocks that are selected across all pages
        const allBlocks = pagesContainerRef.current?.querySelectorAll('.page-content [data-block-id]') || [];
        const selectedBlocks = [];
        
        // Check which blocks are within the selection range
        allBlocks.forEach(block => {
          if (range.intersectsNode(block)) {
            selectedBlocks.push(block);
          }
        });
        
        // If no blocks are selected but there's a selection, it might be partial text selection
        // In this case, we should clear the selection and let the browser handle it
        if (selectedBlocks.length === 0) {
          // Let the browser handle partial text deletion
          return;
        }
        
        // Remove all selected blocks from the document engine
        selectedBlocks.forEach(block => {
          const blockId = block.dataset.blockId;
          if (blockId) {
            // Remove from all pages since removeBlock only works on current page
            documentEngineRef.current.document.pages.forEach(page => {
              const blockIndex = page.blocks.findIndex(b => b.id === blockId);
              if (blockIndex !== -1) {
                page.blocks.splice(blockIndex, 1);
              }
            });
          }
        });
        
        // Clear the selection and place cursor at the beginning of the first page
        const firstPageContent = pagesContainerRef.current?.querySelector('.page .page-content');
        if (firstPageContent) {
          const newRange = document.createRange();
          newRange.setStart(firstPageContent, 0);
          newRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newRange);
        }
        
        // Ensure there's at least one empty block if all content was deleted
        const remainingBlocks = documentEngineRef.current.getAllBlocks();
        if (remainingBlocks.length === 0) {
          documentEngineRef.current.addBlock(
            documentEngineRef.current.createBlock(BLOCK_TYPES.PARAGRAPH, '')
          );
        }
        
        // Re-render the document with updated content
        renderFreshFromEngine();
        return;
      }

      const firstContent = pagesContainerRef.current?.querySelector('.page .page-content');
      if (!firstContent) return;

      // caret inside any .page-content?
      const anchorEl = (sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement);
      const inContent = anchorEl?.closest?.('.page-content');

      // helper: is caret at very start of firstContent
      const atVeryStart = (() => {
        if (!inContent) return false;
        if (inContent !== firstContent) return false;
        const r = sel.getRangeAt(0).cloneRange();
        const before = document.createRange();
        before.selectNodeContents(firstContent);
        before.setEnd(r.startContainer, r.startOffset);
        return before.toString().length === 0;
      })();

      if (!inContent || atVeryStart) {
        event.preventDefault();
        // keep caret at start of firstContent
        const r = document.createRange();
        r.setStart(firstContent, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return;
      }

      // find the page the caret is in
      const page = anchorEl?.closest?.('.page');
      const content = inContent || page?.querySelector('.page-content');

      if (page && content && isCaretAtStartOf(content)) {
        const pages = getPages();
        const idx = pages.indexOf(page);

        // never remove the first page; only remove if this page is empty
        if (idx > 0 && isPageEmpty(page)) {
          event.preventDefault();

          // move caret to end of the previous page's content
          const prevPage = pages[idx - 1];
          const prevContent = prevPage.querySelector('.page-content');
          placeCaretAtEnd(prevContent);

          // remove the empty page
          page.remove();

          // renumber and reflect counters
          renumberPages();
          setCurrentPage(idx); // we just moved to previous page (1-based is idx)
          
          // optional: reflow to be safe (won't recreate the blank page)
          setTimeout(() => {
            schedulePaginate();        // keeps page X of Y consistent
            // no content change, but TOC and others are harmless to call
          }, 0);
          return;
        }
      }
    }

    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    let element = range.startContainer;

    // Find the current block element
    while (element && !element.dataset?.blockId) {
      element = element.parentElement;
    }

    if (element) {
      const blockId = element.dataset.blockId;
      const block = documentEngineRef.current.getBlock(blockId);
      
      if (block?.type === BLOCK_TYPES.LIST) {
        handleListKeyDown(event, element);
      } else {
        handleGeneralKeyDown(event, element, block);
      }
    }
  }, [selectAllAcrossPages, schedulePaginate, checkEarlyBreak]);

  // Handle list-specific keyboard operations
  const handleListKeyDown = (event, listElement) => {
    let listItem = event.target;
    
    // Find the nearest <li> element
    while (listItem && listItem.nodeName !== "LI") {
      listItem = listItem.parentNode;
    }

    if (listItem && listItem.closest(".custom-numbered-list")) {
      if (event.key === "Tab") {
        event.preventDefault();

        if (event.shiftKey) {
          // Shift + Tab: Outdent
          let parentList = listItem.parentNode;
          if (parentList.nodeName === "OL" && parentList.classList.contains("custom-numbered-list")) {
            parentList.parentNode.insertBefore(listItem, parentList.nextSibling);
            if (!parentList.hasChildNodes()) {
              parentList.remove();
            }
          }
        } else {
          // Tab: Indent
          let prevItem = listItem.previousElementSibling;
          if (prevItem) {
            let sublist = prevItem.querySelector("ol");
            if (!sublist) {
              sublist = document.createElement("ol");
              sublist.classList.add("custom-numbered-list");
              prevItem.appendChild(sublist);
            }
            sublist.appendChild(listItem);
          }
        }
      }
    }
  };

  // Handle general keyboard operations
  const handleGeneralKeyDown = (event, element, block) => {
    if (event.key === "Tab") {
      event.preventDefault();
      // Use Range API instead of execCommand
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode('    '));
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    // Enter key handling is now done in handleBeforeInput
  };

  // Add method to get document statistics
  const getDocumentStats = useCallback(() => {
    const blocks = documentEngineRef.current.getAllBlocks();
    return {
      wordCount: DocumentUtils.getWordCount(blocks),
      blockCount: blocks.length,
      blockTypes: blocks.reduce((counts, block) => {
        counts[block.type] = (counts[block.type] || 0) + 1;
        return counts;
      }, {})
    };
  }, []);

  // Method to export document as plain text
  const exportAsText = useCallback(() => {
    const blocks = documentEngineRef.current.getAllBlocks();
    return DocumentUtils.blocksToText(blocks);
  }, []);

  // Method to search within document
  const searchDocument = useCallback((query) => {
    const blocks = documentEngineRef.current.getAllBlocks();
    return DocumentUtils.searchBlocks(blocks, query);
  }, []);

  // Add these methods to window for debugging (optional)
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      window.editorDebug = {
        getDocumentEngine: () => documentEngineRef.current,
        getBlocks: () => documentEngineRef.current.getAllBlocks(),
        getStats: getDocumentStats,
        exportText: exportAsText,
        search: searchDocument,
        getLayoutMetrics: getLayoutMetrics,
        checkEarlyBreak: checkEarlyBreak
      };
    }
  }, [getDocumentStats, exportAsText, searchDocument, getLayoutMetrics, checkEarlyBreak]);

  return (
    <div className="container-fluid">
      <Toolbar
        paperSize={paperSize}
        setPaperSize={setPaperSize}
        docId={docId}
        user={user}
        userName={userName}
        setSubmitDocumentModalVisible={setSubmitDocumentModalVisible}
        orientation={orientation}
        setOrientation={setOrientation}
        // Pass additional props for document stats
        documentStats={getDocumentStats()}
        exportAsText={exportAsText}
        searchDocument={searchDocument}
      />
      <div className="main-container">
        <TOCComponent />
        <div className="content-container">
          <div className="editor-container">
            <div
              ref={pagesContainerRef}
              className="document-renderer"
              contentEditable
              onBeforeInput={handleBeforeInput}
              onInput={handleTextChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
            />
            {/* Header/Footer Manager */}
            <HeaderFooterManager
              containerRef={pagesContainerRef}
              docId={docId || "default-doc"}
              options={{
                pageSelector: ".page",
                headerSelector: ".page-header",
                footerSelector: ".page-footer",
                footerEditSelector: ".page-footer .footer-left, .page-footer",
                pageNumSelector: ".page-footer [data-page-num]",
                injectStyles: true,
              }}
            />
            {/* Floating page counter like Docs */}
            <div className="page-counter-chip">
              Page {currentPage} of {pageCount}
            </div>
          </div>
        </div>
      </div>
      <DocumentSubmit
        visible={submitDocumentModalVisible}
        onCancel={() => setSubmitDocumentModalVisible(false)}
        document={documentData}
        departments={departments}
        users={users}
        user={user}
      />
    </div>
  );
};

export default Editor;