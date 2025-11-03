import React, { useEffect, useRef, useState, useCallback } from "react";
import ReactDOM from "react-dom/client";
import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap-icons/font/bootstrap-icons.css";
import { Toolbar } from "./components/Toolbar";
import useTableOfContents from "./components/TOC";
import { v4 as uuidv4 } from "uuid";
import CommentEditSystem from "./CommentEditSystem";
import HeaderLogoUpload from "./components/HeaderLogoUpload";

import {
  DocumentEngine,
  ContentChangeHandler,
  BLOCK_TYPES,
} from "../../../../../Editor/DocumentEngine";
import {
  PasteHandler,
  HTMLToBlocksParser,
} from "../../../../../Editor/PasteHandler";
import ImagePasteHandler from "../../../../../Editor/ImagePasteHandler";
import HeaderFooterManager from "../../../../../Editor/HeaderFooterManager";

// Locked visuals (allow selection; no "not-allowed" cursor, no user-select: none)
const LOCKED_STYLE = "background:#f7f7f9;border-left:3px solid #d0d4da;";

function mountReact(Node, element, props) {
  let root = element.__reactRoot;
  if (!root) {
    root = ReactDOM.createRoot(element);
    element.__reactRoot = root;
  }
  root.render(<Node {...props} />);
}

const TemplateEditor = ({ user, initialContent, onContentChange }) => {
  const [templateComments, setTemplateComments] = useState([]);
  const [templateSuggestions, setTemplateSuggestions] = useState([]);
  const [paperSize, setPaperSize] = useState("A4");
  const [orientation, setOrientation] = useState("portrait");
  const [sidebarWidth, setSidebarWidth] = useState(200);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);

  const pagesContainerRef = useRef(null);

  const documentEngineRef = useRef(new DocumentEngine());
  const pasteHandlerRef = useRef(null);
  const contentChangeHandlerRef = useRef(null);
  const imagePasteHandlerRef = useRef(null);

  const savedSelectionRef = useRef(null);

  const isPaginatingRef = useRef(false);
  const paginateQueuedRef = useRef(false);
  const paginationTimeoutRef = useRef(null);

  const isProgrammaticChangeRef = useRef(false);

  const schedulePaginateRef = useRef(() => {});
  const renderFreshFromEngineRef = useRef(() => {});
  const getContentHeightRef = useRef(() => 0);

  const [pagesState, setPagesState] = useState([
    {
      id: uuidv4(),
      header: { id: uuidv4(), type: "locked", content: "", logo: null },
      footer: { id: uuidv4(), type: "locked", content: "Footer Text" },
      headerLogoFile: null,
    },
  ]);

  const editorRef = useRef(null);
  const { updateTOC, TOCComponent } = useTableOfContents(
    editorRef,
    sidebarWidth,
    setSidebarWidth
  );
  useEffect(() => {
    editorRef.current = pagesContainerRef.current;
  }, []);

  useEffect(() => {
    const engine = documentEngineRef.current;
    pasteHandlerRef.current = new PasteHandler(engine);
    contentChangeHandlerRef.current = new ContentChangeHandler(engine);
    imagePasteHandlerRef.current = new ImagePasteHandler(engine, pagesContainerRef);
    
    // Set callbacks for image handler
    imagePasteHandlerRef.current.setCallbacks({
      schedulePaginate: () => schedulePaginateRef.current(),
      syncAndNotify: () => syncAndNotify()
    });
    
    // Migrate any old HTML format image blocks to new JSON format
    imagePasteHandlerRef.current.migrateOldImageBlocks();
  }, []);

  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      const container =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      if (
        pagesContainerRef.current &&
        container &&
        pagesContainerRef.current.contains(container)
      ) {
        savedSelectionRef.current = range.cloneRange();
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () =>
      document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  // -------- helpers to size content area ----------
  const getContentHeight = useCallback((page) => {
    const pageHeight = page.offsetHeight;
    const logoStrip = page.querySelector(".page-logo-strip");
    const logoH = logoStrip ? logoStrip.offsetHeight : 0;
    const header = page.querySelector(".page-header");
    const headerH = header ? header.offsetHeight : 0;
    const footer = page.querySelector(".page-footer");
    const footerH = footer ? footer.offsetHeight : 0;
    const content = page.querySelector(".page-content");
    const cs = content ? getComputedStyle(content) : null;
    const vpad =
      cs ? parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) : 0;
    return pageHeight - logoH - headerH - footerH - vpad;
  }, []);
  useEffect(() => {
    getContentHeightRef.current = getContentHeight;
  }, [getContentHeight]);

  const sizePageContent = useCallback((pageEl) => {
    if (!pageEl) return;
    const content = pageEl.querySelector(".page-content");
    if (!content) return;
    pageEl.getBoundingClientRect();
    const max = getContentHeightRef.current(pageEl);
    content.style.boxSizing = "border-box";
    content.style.height = `${max}px`;
    content.style.maxHeight = `${max}px`;
    content.style.overflow = "hidden";
  }, []);

  const sizeAllPages = useCallback(() => {
    (pagesContainerRef.current?.querySelectorAll(".page") || []).forEach((p) =>
      sizePageContent(p)
    );
  }, [sizePageContent]);

  // -------- logo sync across all pages --------
  const updateAllLogoImgs = useCallback((logo) => {
    const root = pagesContainerRef.current;
    if (!root) return;
    const imgs = root.querySelectorAll(".page-logo-img");
    imgs.forEach((img) => {
      if (logo && logo.preview) {
        img.src = logo.preview;
        img.style.display = "block";
        img.style.maxHeight = "60px";
        img.style.objectFit = "contain";
        if (logo.width) img.style.width = `${logo.width}px`;
        else img.style.removeProperty("width");
        if (logo.height) img.style.height = `${logo.height}px`;
        else img.style.removeProperty("height");
      } else {
        img.removeAttribute("src");
        img.style.display = "none";
      }
    });
  }, []);

  // -------- create a page (DOM only) ----------
  const createPage = useCallback(
    (index, snapshot) => {
      const page = document.createElement("div");
      page.className = `page ${paperSize.toLowerCase()} ${orientation}`;
      page.dataset.pageIndex = `Page ${index} of ${index}`;

      // Logo strip
      const logoStrip = document.createElement("div");
      logoStrip.className = "page-logo-strip";
      logoStrip.style.minHeight = "64px";
      logoStrip.style.padding = "6px 8px";
      logoStrip.style.display = "flex";
      logoStrip.style.alignItems = "center";
      logoStrip.style.justifyContent = "space-between";
      logoStrip.style.gap = "8px";

      const logoLeft = document.createElement("div");
      logoLeft.className = "logo-left";
      logoLeft.style.display = "flex";
      logoLeft.style.alignItems = "center";
      const logoImg = document.createElement("img");
      logoImg.className = "page-logo-img";
      logoImg.alt = "Logo";
      logoImg.style.maxHeight = "60px";
      logoImg.style.objectFit = "contain";
      logoImg.style.display = "none";
      // If snapshot has a logo, show it
      const snapLogo =
        snapshot?.header?.logo || pagesState[0]?.header?.logo || null;
      if (snapLogo && snapLogo.preview) {
        logoImg.src = snapLogo.preview;
        logoImg.style.display = "block";
        if (snapLogo.width) logoImg.style.width = `${snapLogo.width}px`;
        if (snapLogo.height) logoImg.style.height = `${snapLogo.height}px`;
      }
      logoLeft.appendChild(logoImg);

      const logoRight = document.createElement("div");
      logoRight.className = "logo-right";
      const logoMount = document.createElement("div");
      logoMount.className = "logo-mount";
      logoRight.appendChild(logoMount);

      logoStrip.appendChild(logoLeft);
      logoStrip.appendChild(logoRight);

      // Header (non-editable)
      const header = document.createElement("div");
      header.className = "page-header";
      header.contentEditable = "false";

      const headerInner = document.createElement("div");
      headerInner.className = "header-inner";
      headerInner.style.padding = "0 24px";

      const headerText = document.createElement("div");
      headerText.className = "header-text";
      headerText.contentEditable = "false";
      headerText.style.minHeight = "28px";
      headerText.style.padding = "8px 0";
      headerText.style.whiteSpace = "pre-wrap";
      headerText.style.wordBreak = "break-word";
      headerText.textContent = snapshot?.header?.content || "";
      headerInner.appendChild(headerText);
      header.appendChild(headerInner);

      // Content (own host — restore your original behavior)
      const content = document.createElement("div");
      content.className = "page-content";
      content.contentEditable = "true";
      content.setAttribute("data-page", index);
      content.tabIndex = 0;

      // 🔧 left-align to avoid centered caret on empty hosts
      content.style.textAlign = "left";

      // Footer (non-editable)
      const footer = document.createElement("div");
      footer.className = "page-footer";
      footer.contentEditable = "false";

      const footerInner = document.createElement("div");
      footerInner.className = "footer-inner";
      footerInner.style.padding = "0 24px";

      const footerText = document.createElement("div");
      footerText.className = "footer-text";
      footerText.contentEditable = "false";
      footerText.style.padding = "6px 0";
      footerText.style.whiteSpace = "pre-wrap";
      footerText.style.wordBreak = "break-word";
      footerText.textContent = snapshot?.footer?.content || "";
      footerInner.appendChild(footerText);
      footer.appendChild(footerInner);

      // Header edit handlers
      headerText.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        headerText.contentEditable = "true";
        headerText.focus();
        const r = document.createRange();
        r.selectNodeContents(headerText);
        r.collapse(false);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      headerText.addEventListener("blur", () => {
        headerText.contentEditable = "false";
        const newText = headerText.textContent || "";
        setPagesState((prev) => {
          const p = [...prev];
          const idx = Math.max(0, index - 1);
          if (p[idx])
            p[idx] = { ...p[idx], header: { ...p[idx].header, content: newText } };
          return p;
        });
        setTimeout(() => schedulePaginateRef.current(), 0);
      });

      // Footer edit handlers
      footerText.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        footerText.contentEditable = "true";
        footerText.focus();
        const r = document.createRange();
        r.selectNodeContents(footerText);
        r.collapse(false);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      footerText.addEventListener("blur", () => {
        footerText.contentEditable = "false";
        const newText = footerText.textContent || "";
        setPagesState((prev) => {
          const p = [...prev];
          const idx = Math.max(0, index - 1);
          if (p[idx])
            p[idx] = { ...p[idx], footer: { ...p[idx].footer, content: newText } };
          return p;
        });
        setTimeout(() => schedulePaginateRef.current(), 0);
      });

      // Assemble page
      page.appendChild(logoStrip);
      page.appendChild(header);
      page.appendChild(content);
      page.appendChild(footer);

      sizePageContent(page);

      // 🔧 ensure-first-block: create an empty paragraph block
      // as soon as the user focuses/clicks into an empty host.
      const ensureFirstBlock = () => {
        if (content.querySelector("[data-block-id]")) return;

        const engine = documentEngineRef.current;
        // create a real empty block in the engine
        const newBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, "");
        engine.addBlock(newBlock);

        // and mirror it in the DOM
        const p = document.createElement("p");
        p.setAttribute("data-block-id", newBlock.id);
        p.contentEditable = "true";
        // use an empty p (no ZWSP); browsers can place caret in empty p
        content.appendChild(p);

        // place caret at the start of the new block (left)
        const r = document.createRange();
        r.setStart(p, 0);
        r.collapse(true);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
      };

      content.addEventListener("focus", ensureFirstBlock);
      content.addEventListener("mousedown", ensureFirstBlock);

      // Mount upload widget (isolated React)
      mountReact(HeaderLogoUpload, logoMount, {
        pageId: snapshot?.id || `page-${index}`,
        header: snapshot?.header || { content: "" },
        onLogoUpload: (logoData) => {
          const { file, preview, width, height } = logoData;
          setPagesState((prev) => {
            const p = [...prev];
            const idx = Math.max(0, index - 1);
            const updated = {
              ...(p[idx] || { id: uuidv4(), header: {}, footer: {} }),
              header: {
                ...(p[idx]?.header || {}),
                logo: { preview, width, height },
              },
              headerLogoFile: file,
            };
            p[idx] = updated;
            if (idx !== 0 && p[0]) {
              p[0] = {
                ...p[0],
                header: {
                  ...(p[0].header || {}),
                  logo: { preview, width, height },
                },
                headerLogoFile: file,
              };
            }
            return p;
          });
          updateAllLogoImgs({ preview, width, height });
          setTimeout(() => schedulePaginateRef.current(), 0);
        },
        onLogoRemove: () => {
          setPagesState((prev) => {
            const p = [...prev];
            const idx = Math.max(0, index - 1);
            if (p[idx])
              p[idx] = {
                ...p[idx],
                header: { ...(p[idx].header || {}), logo: null },
                headerLogoFile: null,
              };
            if (p[0])
              p[0] = {
                ...p[0],
                header: { ...(p[0].header || {}), logo: null },
                headerLogoFile: null,
              };
            return p;
          });
          updateAllLogoImgs(null);
          setTimeout(() => schedulePaginateRef.current(), 0);
        },
      });

      return page;
    },
    [orientation, paperSize, sizePageContent, pagesState, updateAllLogoImgs]
  );

  const clearPages = () => {
    const container = pagesContainerRef.current;
    if (!container) return;
    container.innerHTML = "";
  };

  const ensureOnePage = () => {
    const container = pagesContainerRef.current;
    if (!container) return null;
    let page = container.querySelector(".page");
    if (!page) {
      const snapshot = pagesState[0] || {};
      const snapWithLogo = {
        ...snapshot,
        header: {
          ...(snapshot.header || {}),
          logo: snapshot.header?.logo ?? null,
        },
      };
      page = createPage(1, snapWithLogo);
      container.appendChild(page);
    }
    return page;
  };

  // Normalize content
  const normalizePageContentStructure = useCallback(() => {
    const container = pagesContainerRef.current;
    if (!container) return;
    const contents = Array.from(
      container.querySelectorAll(".page .page-content")
    );

    contents.forEach((pc) => {
      const hasAnyBlock = pc.querySelector("[data-block-id]");
      if (!hasAnyBlock) {
        const newBlock = documentEngineRef.current.createBlock(
          BLOCK_TYPES.PARAGRAPH,
          "\u200B"
        );
        documentEngineRef.current.addBlock(newBlock);
        const p = document.createElement("p");
        p.setAttribute("data-block-id", newBlock.id);
        p.contentEditable = "true";
        p.textContent = "\u200B";
        pc.appendChild(p);
        return;
      }

      const childNodes = Array.from(pc.childNodes);
      childNodes.forEach((node) => {
        if (
          node.nodeType === Node.TEXT_NODE &&
          node.textContent &&
          node.textContent.trim() !== ""
        ) {
          const text = node.textContent;
          node.remove();
          const block = documentEngineRef.current.createBlock(
            BLOCK_TYPES.PARAGRAPH,
            text
          );
          documentEngineRef.current.addBlock(block);
          const el = document.createElement("p");
          el.setAttribute("data-block-id", block.id);
          el.contentEditable = "true";
          el.textContent = text;
          pc.appendChild(el);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node;
          if (
            !el.hasAttribute("data-block-id") &&
            !el.classList.contains("page-header") &&
            !el.classList.contains("page-footer") &&
            !el.classList.contains("page-logo-strip")
          ) {
            const html = el.textContent || "";
            const block = documentEngineRef.current.createBlock(
              BLOCK_TYPES.PARAGRAPH,
              html
            );
            documentEngineRef.current.addBlock(block);
            el.setAttribute("data-block-id", block.id);
            el.contentEditable = "true";
          }
        }
      });
    });
  }, []);

  // ===== Utilities for cross-host selection/delete =====
  const getBlockAndOffset = useCallback((containerNode, offset) => {
    let node = containerNode;
    if (node && node.nodeType === Node.TEXT_NODE) node = node.parentNode;
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    const blockEl = node.closest("[data-block-id]");
    if (!blockEl) return null;
    const pre = document.createRange();
    pre.selectNodeContents(blockEl);
    try {
      pre.setEnd(containerNode, offset);
    } catch (e) {
      pre.collapse(false);
    }
    const pos = pre.toString().length;
    return {
      blockEl,
      blockId: blockEl.getAttribute("data-block-id"),
      pos,
      text: blockEl.textContent || "",
    };
  }, []);

  // Pagination (caret-safe)
  const schedulePaginate = useCallback(() => {
    if (isPaginatingRef.current) {
      paginateQueuedRef.current = true;
      return;
    }
    normalizePageContentStructure();

    // SAVE CARET before DOM reshuffles
    let savedCaret = null;
    try {
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        savedCaret = getBlockAndOffset(range.startContainer, range.startOffset);
      }
    } catch (_) {
      // ignore
    }

    requestAnimationFrame(() => {
      const container = pagesContainerRef.current;
      if (!container) return;

      if (isPaginatingRef.current) {
        paginateQueuedRef.current = true;
        return;
      }
      isPaginatingRef.current = true;

      const firstPage = ensureOnePage();
      const firstContent = firstPage.querySelector(".page-content");

      Array.from(container.querySelectorAll(":scope > [data-block-id]")).forEach(
        (n) => firstContent.appendChild(n)
      );

      const nodes = Array.from(
        container.querySelectorAll(".page-content [data-block-id]")
      );
      const uniqueById = [];
      const seen = new Set();
      for (const n of nodes) {
        const id = n.getAttribute("data-block-id");
        if (id && !seen.has(id)) {
          seen.add(id);
          uniqueById.push(n);
        } else {
          n.remove();
        }
      }
      uniqueById.forEach((n) => firstContent.appendChild(n));

      sizeAllPages();
      firstPage.getBoundingClientRect();

      const items = Array.from(
        firstContent.querySelectorAll(":scope > [data-block-id]")
      );
      firstContent.innerHTML = "";

      let pages = [firstPage];
      let currentContent = firstContent;

      for (const el of items) {
        currentContent.appendChild(el);
        // Force a layout recalculation to get accurate measurements
        currentContent.getBoundingClientRect();
        
        if (currentContent.scrollHeight > currentContent.clientHeight) {
          // Remove the element that caused overflow
          currentContent.removeChild(el);
          
          // Create new page
          const newIndex = pages.length + 1;
          const base0 = pagesState[0] || {};
          const inherit = {
            id: uuidv4(),
            header: {
              content: base0.header?.content || "",
              logo: base0.header?.logo || null,
            },
            footer: { content: base0.footer?.content || "" },
          };
          const snapshot = pagesState[newIndex - 1] || inherit;
          const newPage = createPage(newIndex, snapshot);
          container.appendChild(newPage);
          pages.push(newPage);
          
          // Get new page content and ensure it's properly sized
          currentContent = newPage.querySelector(".page-content");
          sizePageContent(newPage);
          
          // Clear any existing content and add the element
          currentContent.innerHTML = "";
          currentContent.appendChild(el);
          
          // Force reflow to ensure proper positioning
          currentContent.getBoundingClientRect();
        }
      }

      // Remove trailing empties
      const allPages = Array.from(container.querySelectorAll(".page"));
      for (let i = allPages.length - 1; i >= 1; i--) {
        const pg = allPages[i];
        const hasBlock = pg.querySelector(".page-content [data-block-id]");
        const text = (pg.querySelector(".page-content")?.textContent || "").trim();
        if (!hasBlock && !text) pg.remove();
      }
      
      // Fix content positioning on all pages, especially the last one
      const remainingPages = Array.from(container.querySelectorAll(".page"));
      remainingPages.forEach((page, pageIndex) => {
        const pageContent = page.querySelector(".page-content");
        if (pageContent) {
          // Ensure content area is properly sized
          sizePageContent(page);
          
          // Reset any misaligned content positioning
          pageContent.style.display = 'flex';
          pageContent.style.flexDirection = 'column';
          pageContent.style.justifyContent = 'flex-start';
          pageContent.style.alignItems = 'stretch';
          
          // Ensure first element has no top margin
          const firstBlock = pageContent.querySelector('[data-block-id]:first-child');
          if (firstBlock) {
            firstBlock.style.marginTop = '0';
            firstBlock.style.paddingTop = '0';
          }
          
          // Force a reflow to apply changes
          pageContent.getBoundingClientRect();
        }
      });

      const finalPages = Array.from(container.querySelectorAll(".page"));
      finalPages.forEach(
        (p, idx) => (p.dataset.pageIndex = `Page ${idx + 1} of ${finalPages.length}`)
      );
      setPageCount(finalPages.length);

      const sel = document.getSelection();
      if (sel && sel.anchorNode) {
        const owning = sel.anchorNode.parentElement?.closest(".page");
        if (owning) {
          const idx = finalPages.indexOf(owning);
          setCurrentPage(Math.max(1, idx + 1));
        }
      }

      // Re-apply locked visuals (idempotent)
      container
        .querySelectorAll(".page-content [data-block-id]")
        .forEach((el) => {
          const id = el.getAttribute("data-block-id");
          const blk = documentEngineRef.current.getBlock(id);
          if (blk?.locked) {
            el.setAttribute("contenteditable", "false");
            el.setAttribute(
              "style",
              `${el.getAttribute("style") || ""};${LOCKED_STYLE}`
            );
          } else {
            el.setAttribute("contenteditable", "true");
            const style = (el.getAttribute("style") || "")
              .split(";")
              .filter(
                (s) =>
                  s &&
                  !s.startsWith("background") &&
                  !s.startsWith("border-left")
              )
              .join(";");
            el.setAttribute("style", style);
          }
        });

      // Ensure logo imgs reflect latest
      updateAllLogoImgs(pagesState[0]?.header?.logo || null);

      // RESTORE CARET to the saved logical position
      try {
        if (savedCaret && savedCaret.blockId != null) {
          const host = pagesContainerRef.current;
          const anchorEl =
            host && host.querySelector(`[data-block-id="${savedCaret.blockId}"]`);
          if (anchorEl) {
            let remaining = savedCaret.pos != null ? savedCaret.pos : 0;
            const walker = document.createTreeWalker(
              anchorEl,
              NodeFilter.SHOW_TEXT,
              null
            );
            let node = walker.nextNode();
            while (node && remaining > (node.textContent?.length || 0)) {
              remaining -= node.textContent.length;
              node = walker.nextNode();
            }
            const range = document.createRange();
            if (node) {
              range.setStart(
                node,
                Math.max(0, Math.min(remaining, node.textContent.length))
              );
            } else {
              range.setStart(anchorEl, anchorEl.childNodes.length);
            }
            range.collapse(true);
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(range);
          }
        }
      } catch (_) {}

      isPaginatingRef.current = false;
      if (paginateQueuedRef.current) {
        paginateQueuedRef.current = false;
        schedulePaginateRef.current();
      }
    });
  }, [createPage, normalizePageContentStructure, pagesState, sizeAllPages, updateAllLogoImgs, getBlockAndOffset]);

  useEffect(() => {
    schedulePaginateRef.current = schedulePaginate;
  }, [schedulePaginate]);

  const renderFreshFromEngine = useCallback(() => {
    if (!pagesContainerRef.current) return;
    isProgrammaticChangeRef.current = true;

    // Save caret location
    const sel = window.getSelection();
    let saved = null;
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      let el =
        range.startContainer.nodeType === 1
          ? range.startContainer
          : range.startContainer.parentElement;
      const blockEl = el?.closest?.("[data-block-id]");
      if (blockEl) {
        const pre = document.createRange();
        pre.selectNodeContents(blockEl);
        pre.setEnd(range.startContainer, range.startOffset);
        saved = { blockId: blockEl.getAttribute("data-block-id"), offset: pre.toString().length };
      }
    }

    clearPages();
    const firstPage = ensureOnePage();
    const firstContent = firstPage.querySelector(".page-content");
    firstContent.innerHTML = documentEngineRef.current.toHTML();

    // Apply locked visuals pre-paginate
    firstContent.querySelectorAll("[data-block-id]").forEach((el) => {
      const id = el.getAttribute("data-block-id");
      const blk = documentEngineRef.current.getBlock(id);
      if (blk?.locked) {
        el.setAttribute("contenteditable", "false");
        el.setAttribute("style", `${el.getAttribute("style") || ""};${LOCKED_STYLE}`);
      } else {
        el.setAttribute("contenteditable", "true");
      }
    });

    sizePageContent(firstPage);
    schedulePaginateRef.current();

    // Restore caret
    requestAnimationFrame(() => {
      if (saved) {
        const el = pagesContainerRef.current?.querySelector(
          `[data-block-id="${saved.blockId}"]`
        );
        if (el) {
          let remaining = saved.offset;
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
          let node = walker.nextNode();
          while (node && remaining > (node.textContent?.length || 0)) {
            remaining -= node.textContent.length;
            node = walker.nextNode();
          }
          const r = document.createRange();
          if (node) r.setStart(node, remaining);
          else r.setStart(el, el.childNodes.length);
          r.collapse(true);
          const s = window.getSelection();
          s.removeAllRanges();
          s.addRange(r);
        }
      }
      isProgrammaticChangeRef.current = false;
    });
  }, [sizePageContent]);

  useEffect(() => {
    renderFreshFromEngineRef.current = renderFreshFromEngine;
  }, [renderFreshFromEngine]);

  // -------- Initial load --------
  useEffect(() => {
    if (pagesContainerRef.current && typeof initialContent?.content === "string") {
      const engine = documentEngineRef.current;
      engine.getCurrentPage().blocks = [];

      if (initialContent.content.trim() === "") {
        engine.addBlock(engine.createBlock(BLOCK_TYPES.PARAGRAPH, ""));
      } else {
        const parser = new HTMLToBlocksParser(engine);
        const parsedBlocks = parser.parseHTML(initialContent.content);
        parsedBlocks.forEach((b) => engine.addBlock(b));
      }

      if (initialContent.headerLogoFile) {
        const preview = URL.createObjectURL(initialContent.headerLogoFile);
        setPagesState((prev) => {
          const p = [...prev];
          p[0] = {
            ...(p[0] || { id: uuidv4(), header: {}, footer: {} }),
            headerLogoFile: initialContent.headerLogoFile,
            header: {
              ...(p[0]?.header || {}),
              logo: { preview, width: 100, height: 60 },
            },
          };
          return p;
        });
      }

      renderFreshFromEngineRef.current();
      updateAllLogoImgs(pagesState[0]?.header?.logo || null);
      updateTOC();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialContent, updateTOC]);

  const debouncedPaginate = useCallback(() => {
    if (paginationTimeoutRef.current) clearTimeout(paginationTimeoutRef.current);
    paginationTimeoutRef.current = setTimeout(
      () => schedulePaginateRef.current(),
      100
    );
  }, []);

  const syncAndNotify = useCallback(() => {
    if (isProgrammaticChangeRef.current) return;
    if (!pagesContainerRef.current) return;

    contentChangeHandlerRef.current.handleContentChange(
      pagesContainerRef.current,
      () => {
        const html = documentEngineRef.current.toHTML();
        
        // Normalizer ensures comments and suggestions have identical, expected shape
        const normalizeElement = (el, fallbackType = 'comment') => ({
          id: el.id,
          user: el.user || el.author || 'Template Author',
          author: el.author || el.user || 'Template Author',
          userId: el.userId ?? null,
          userEmail: el.userEmail ?? el.email ?? null,
          email: el.email ?? el.userEmail ?? null,
          text: el.text ?? '',
          highlightedText: el.highlightedText ?? el.selectedText ?? '',
          selectedText: el.selectedText ?? el.highlightedText ?? '',
          type: el.type ?? fallbackType,
          status: el.status ?? (el.type === 'suggestededit' ? 'pending' : 'open'),
          replies: Array.isArray(el.replies) ? el.replies : [],
          fragmentId: el.fragmentId ?? `fragment-${el.id}`,
          timestamp: el.timestamp ?? new Date().toISOString(),
          avatar: el.avatar ?? null,
        });

        const normalizedComments = (templateComments || []).map(c => normalizeElement(c, 'comment'));
        const normalizedSuggestions = (templateSuggestions || []).map(s => normalizeElement(s, 'suggestededit'));

        const changeData = {
          content: html,
          paperSize,
          lastModified: new Date().toISOString(),
          comments: normalizedComments,
          suggestions: normalizedSuggestions
        };
        console.log('📤 TemplateEditor - sending to CreateTemplate (normalized):', {
          contentLength: html.length,
          commentsCount: normalizedComments.length,
          suggestionsCount: normalizedSuggestions.length
        });
        onContentChange?.(changeData);
         updateTOC();

        pagesContainerRef.current
          .querySelectorAll(".page-content [data-block-id]")
          .forEach((el) => {
            const id = el.getAttribute("data-block-id");
            const blk = documentEngineRef.current.getBlock(id);
            if (blk?.locked) {
              el.setAttribute("contenteditable", "false");
              el.setAttribute(
                "style",
                `${el.getAttribute("style") || ""};${LOCKED_STYLE}`
              );
            } else {
              el.setAttribute("contenteditable", "true");
              const style = (el.getAttribute("style") || "")
                .split(";")
                .filter(
                  (s) =>
                    s &&
                    !s.startsWith("background") &&
                    !s.startsWith("border-left")
                )
                .join(";");
              el.setAttribute("style", style);
            }
          });

        updateAllLogoImgs(pagesState[0]?.header?.logo || null);

        debouncedPaginate();
      }
    );
  }, [onContentChange, paperSize, updateTOC, debouncedPaginate, pagesState, updateAllLogoImgs, templateComments, templateSuggestions]);
  
  // Handle comments and suggestions changes
  const handleCommentsChange = useCallback((changeData) => {
    if (!changeData) return;
    
    console.log('📝 TemplateEditor - handleCommentsChange called with:', changeData);
    
    let updatedComments = templateComments;
    let updatedSuggestions = templateSuggestions;
    
    switch (changeData.action) {
      case 'add_element':
        if (changeData.elementType === 'comment') {
          const exists = templateComments.some(c => c.id === changeData.element.id);
          if (!exists) {
            updatedComments = [...templateComments, changeData.element];
            setTemplateComments(updatedComments);
          }
        } else if (changeData.elementType === 'suggestededit') {
          const exists = templateSuggestions.some(s => s.id === changeData.element.id);
          if (!exists) {
            updatedSuggestions = [...templateSuggestions, changeData.element];
            setTemplateSuggestions(updatedSuggestions);
          }
        }
        break;
        
      case 'remove_element':
        if (changeData.elementType === 'comment') {
          updatedComments = templateComments.filter(c => c.id !== changeData.elementId);
          setTemplateComments(updatedComments);
        } else if (changeData.elementType === 'suggestededit') {
          updatedSuggestions = templateSuggestions.filter(s => s.id !== changeData.elementId);
          setTemplateSuggestions(updatedSuggestions);
        }
        break;
        
      default:
        break;
    }
    
    console.log('📝 TemplateEditor - updated arrays:', {
      commentsCount: updatedComments.length,
      suggestionsCount: updatedSuggestions.length,
      action: changeData.action,
      elementType: changeData.elementType
    });
    
    // Trigger content change with updated comments/suggestions immediately
    setTimeout(() => {
      console.log('📝 TemplateEditor - triggering syncAndNotify with updated arrays');
      syncAndNotify(updatedComments, updatedSuggestions);
    }, 50); // Reduced delay to prevent race conditions
  }, [syncAndNotify, templateComments, templateSuggestions]);

  const deleteAcrossHosts = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;

    const range = sel.getRangeAt(0);
    const startHost = (range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement
    )?.closest(".page-content");
    const endHost = (range.endContainer.nodeType === Node.ELEMENT_NODE
      ? range.endContainer
      : range.endContainer.parentElement
    )?.closest(".page-content");

    if (!startHost || !endHost || startHost === endHost) {
      return false;
    }

    if (contentChangeHandlerRef.current && pagesContainerRef.current) {
      contentChangeHandlerRef.current.syncDOMToBlocks(pagesContainerRef.current);
    }

    const startCtx = getBlockAndOffset(range.startContainer, range.startOffset);
    const endCtx = getBlockAndOffset(range.endContainer, range.endOffset);
    if (!startCtx || !endCtx) return false;

    const engine = documentEngineRef.current;
    const pg = engine.getCurrentPage();

    const startIdx = pg.blocks.findIndex((b) => b.id === startCtx.blockId);
    const endIdx = pg.blocks.findIndex((b) => b.id === endCtx.blockId);
    if (startIdx === -1 || endIdx === -1) return false;

    let sIdx = startIdx;
    let eIdx = endIdx;
    let sPos = startCtx.pos;
    let ePos = endCtx.pos;
    let sText = startCtx.text;
    let eText = endCtx.text;

    if (sIdx > eIdx || (sIdx === eIdx && sPos > ePos)) {
      [sIdx, eIdx] = [eIdx, sIdx];
      [sPos, ePos] = [ePos, sPos];
      [sText, eText] = [eText, sText];
    }

    const before = sText.slice(0, sPos);
    const after = eText.slice(ePos);

    engine.updateBlock(pg.blocks[sIdx].id, { content: before + after });

    const deleteCount = eIdx - sIdx;
    if (deleteCount > 0) {
      pg.blocks.splice(sIdx + 1, deleteCount);
    }

    renderFreshFromEngineRef.current();

    requestAnimationFrame(() => {
      const anchorEl = pagesContainerRef.current?.querySelector(
        `[data-block-id="${pg.blocks[sIdx].id}"]`
      );
      if (anchorEl) {
        let remaining = before.length;
        const walker = document.createTreeWalker(anchorEl, NodeFilter.SHOW_TEXT, null);
        let node = walker.nextNode();
        while (node && remaining > (node.textContent?.length || 0)) {
          remaining -= node.textContent.length;
          node = walker.nextNode();
        }
        const r = document.createRange();
        if (node) r.setStart(node, remaining);
        else r.setStart(anchorEl, anchorEl.childNodes.length);
        r.collapse(true);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
      }
    });

    const html = engine.toHTML();
    onContentChange?.({
      content: html,
      paperSize,
      lastModified: new Date().toISOString(),
    });
    updateTOC();
    schedulePaginateRef.current();

    return true;
  }, [getBlockAndOffset, onContentChange, paperSize, updateTOC]);

  // -------- Lock/unlock selection --------
  const handleMakeEditable = useCallback(() => {
    let sel = window.getSelection();
    let range =
      sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;

    if (!range && savedSelectionRef.current) {
      range = savedSelectionRef.current.cloneRange();
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
      sel = s;
    }
    if (!range) return;

    if (contentChangeHandlerRef.current && pagesContainerRef.current) {
      contentChangeHandlerRef.current.syncDOMToBlocks(pagesContainerRef.current);
    }

    // Find the owning block
    let containerNode = range.commonAncestorContainer;
    if (containerNode.nodeType === Node.TEXT_NODE)
      containerNode = containerNode.parentNode;
    const blockElement = containerNode.closest?.("[data-block-id]");
    if (!blockElement) return;

    const blockId = blockElement.getAttribute("data-block-id");
    const engine = documentEngineRef.current;
    const block = engine.getBlock(blockId);
    if (!block) return;

    // --------- UNLOCK: unwrap any locked spans intersecting selection ----------
    const lockedSpans = Array.from(
      blockElement.querySelectorAll(".locked-text.locked")
    ).filter((span) => {
      try {
        return range.intersectsNode(span);
      } catch {
        const spanRange = document.createRange();
        spanRange.selectNode(span);
        return !(
          range.compareBoundaryPoints(Range.END_TO_START, spanRange) <= 0 ||
          range.compareBoundaryPoints(Range.START_TO_END, spanRange) >= 0
        );
      }
    });

    if (lockedSpans.length > 0) {
      lockedSpans.forEach((span) => {
        const textNode = document.createTextNode(span.textContent || "");
        span.replaceWith(textNode);
      });
      blockElement.normalize();
      engine.updateBlock(blockId, { content: blockElement.innerHTML });
      sel.removeAllRanges();

      const html = engine.toHTML();
      onContentChange?.({
        content: html,
        paperSize,
        lastModified: new Date().toISOString(),
      });
      updateTOC();
      return;
    }

    // --------- LOCK: wrap selected text ----------
    if (sel.isCollapsed) return;

    const span = document.createElement("span");
    span.className = "locked-text locked";
    span.setAttribute("contenteditable", "false");
    span.setAttribute("data-locked", "true");
    span.style.cssText =
      "background:#f7f7f9;border-left:2px solid #d0d4da;padding:1px 2px;border-radius:2px;display:inline;";

    const selectedText = range.toString();
    span.textContent = selectedText;
    range.deleteContents();
    range.insertNode(span);

    blockElement.normalize();
    engine.updateBlock(blockId, { content: blockElement.innerHTML });

    const afterRange = document.createRange();
    afterRange.setStartAfter(span);
    afterRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(afterRange);

    const html = engine.toHTML();
    onContentChange?.({
      content: html,
      paperSize,
      lastModified: new Date().toISOString(),
    });
    updateTOC();
  }, [onContentChange, paperSize, updateTOC]);

  const commentEditSystem = CommentEditSystem({
    user,
    pagesContainerRef,
    onContentChange: handleCommentsChange,
    showFloatingElements: true,
    handleMakeEditable,
  });
  const { FloatingToolbar, RightRail } = commentEditSystem;

  // -------- keyboard & input --------
  const handleEnter = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    let el =
      range.startContainer.nodeType === 1
        ? range.startContainer
        : range.startContainer.parentElement;
    const blockEl = el?.closest?.("[data-block-id]");
    if (!blockEl) return false;

    const blockId = blockEl.getAttribute("data-block-id");
    const engine = documentEngineRef.current;
    const block = engine.getBlock(blockId);
    if (!block) return false;

    // Define text-based block types that support our custom line breaking behavior
    const textTypes = new Set([
      BLOCK_TYPES.PARAGRAPH,
      BLOCK_TYPES.HEADING,
      BLOCK_TYPES.QUOTE,
      BLOCK_TYPES.CODE,
    ]);
    
    // For complex formatted content like tables, allow native browser behavior
    if (!textTypes.has(block.type)) {
      // Check if we're inside a table cell or other complex structure
      const isInComplexStructure = el.closest('table, tr, td, th') || 
                                   blockEl.querySelector('table, tr, td, th');
      if (isInComplexStructure) {
        // For tables and complex structures, let the browser handle Enter naturally
        return false; // Allow native behavior
      }
      // For other non-text blocks, still try our custom handler
    }

    const fullText = blockEl.textContent ?? "";
    const prefixRange = document.createRange();
    prefixRange.selectNodeContents(blockEl);
    prefixRange.setEnd(range.startContainer, range.startOffset);
    const cursorPosition = prefixRange.toString().length;

    const leftText = fullText.slice(0, cursorPosition);
    const rightText = fullText.slice(cursorPosition);

    const newBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, rightText);
    engine.updateBlock(blockId, { content: leftText });

    const pg = engine.getCurrentPage();
    const currentIndex = pg.blocks.findIndex((b) => b.id === blockId);
    engine.addBlock(newBlock, currentIndex + 1);

    const newEl = document.createElement("p");
    newEl.setAttribute("data-block-id", newBlock.id);
    newEl.textContent = rightText;
    newEl.contentEditable = "true";
    blockEl.parentElement.insertBefore(newEl, blockEl.nextSibling);
    blockEl.textContent = leftText;

    const newRange = document.createRange();
    newRange.setStart(newEl, 0);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);

    setTimeout(() => {
      syncAndNotify();
      schedulePaginateRef.current();
    }, 50);
    
    return true; // Indicate we handled the event
  }, [syncAndNotify]);

  const getActivePageContent = useCallback(() => {
    const root = pagesContainerRef.current;
    if (!root) return null;
    const sel = window.getSelection();
    const node =
      sel && sel.rangeCount
        ? sel.anchorNode.nodeType === 1
          ? sel.anchorNode
          : sel.anchorNode.parentElement
        : null;
    const inContent = node?.closest?.(".page-content");
    if (inContent) return inContent;
    const first = root.querySelector(".page .page-content");
    if (first) {
      const r = document.createRange();
      r.setStart(first, 0);
      r.collapse(true);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
    return first;
  }, []);

  const positionCursorAtEndOfBlock = useCallback((blockId) => {
    const container = pagesContainerRef.current;
    if (!container) return;
    
    const blockElement = container.querySelector(`[data-block-id="${blockId}"]`);
    if (!blockElement) return;
    
    // Find the page containing this block to update current page
    const owningPage = blockElement.closest('.page');
    if (owningPage) {
      const pages = Array.from(container.querySelectorAll('.page'));
      const pageIndex = pages.indexOf(owningPage);
      if (pageIndex >= 0) {
        setCurrentPage(pageIndex + 1);
      }
    }
    
    // Position cursor at the end of the block
    const range = document.createRange();
    
    // Find the last text node in the block
    const walker = document.createTreeWalker(
      blockElement,
      NodeFilter.SHOW_TEXT,
      null
    );
    
    let lastTextNode = null;
    let node = walker.nextNode();
    while (node) {
      lastTextNode = node;
      node = walker.nextNode();
    }
    
    if (lastTextNode) {
      // Position at end of last text node
      range.setStart(lastTextNode, lastTextNode.textContent.length);
    } else {
      // If no text nodes, position at end of block element
      range.setStart(blockElement, blockElement.childNodes.length);
    }
    
    range.collapse(true);
    
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    
    // Focus the block element to ensure it's editable
    if (blockElement.contentEditable === 'true') {
      blockElement.focus();
    }
    
    // Scroll the block into view if necessary
    blockElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const handlePaste = useCallback(
    async (event) => {
      event.preventDefault();
      const targetContent =
        getActivePageContent() ||
        ensureOnePage()?.querySelector(".page-content");
      if (!targetContent) return;

      let directImageHandled = false;
      let lastInsertedBlockId = null;
      
      // First, try handling direct image files (screenshots, etc.)
      // This will only process direct image files, not HTML containing images
      if (imagePasteHandlerRef.current) {
        directImageHandled = await imagePasteHandlerRef.current.handleImagePaste(
          event.nativeEvent || event,
          targetContent
        );
        if (directImageHandled) {
          lastInsertedBlockId = imagePasteHandlerRef.current.getLastInsertedBlockId?.();
        }
      }

      // If no direct image was handled, process clipboard content (text/HTML)
      // This handles all mixed content scenarios (text + images from HTML)
      if (!directImageHandled && pasteHandlerRef.current) {
        await pasteHandlerRef.current.handlePaste(
          event.nativeEvent || event,
          targetContent
        );
        lastInsertedBlockId = pasteHandlerRef.current.getLastInsertedBlockId();
      }

      // Handle post-paste operations
      if (directImageHandled || lastInsertedBlockId) {
        setTimeout(() => {
          syncAndNotify();
          schedulePaginateRef.current();
          
          // Position cursor at the end of the last pasted content after pagination
          setTimeout(() => {
            if (lastInsertedBlockId) {
              positionCursorAtEndOfBlock(lastInsertedBlockId);
              // Clear the stored block IDs
              if (pasteHandlerRef.current.clearLastInsertedBlockId) {
                pasteHandlerRef.current.clearLastInsertedBlockId();
              }
              if (imagePasteHandlerRef.current.clearLastInsertedBlockId) {
                imagePasteHandlerRef.current.clearLastInsertedBlockId();
              }
            }
          }, 100); // Wait for pagination to complete
        }, 0);
      }
    },
    [getActivePageContent, syncAndNotify]
  );

  const debouncedPaginateInput = useCallback(() => {
    if (paginationTimeoutRef.current) clearTimeout(paginationTimeoutRef.current);
    paginationTimeoutRef.current = setTimeout(
      () => schedulePaginateRef.current(),
      100
    );
  }, []);

  const handleBeforeInput = useCallback(
    (e) => {
      const inputType = (e.nativeEvent && e.nativeEvent.inputType) || "";
      if (inputType === "insertFromPaste") {
        e.preventDefault();
        handlePaste(e);
        return;
      }
      if (inputType === "insertParagraph") {
        // Try custom handling first
        const handled = handleEnter();
        if (handled) {
          // Our custom handler processed the paragraph insertion
          e.preventDefault();
          return;
        }
        // If not handled, allow native browser behavior for complex content
        // Schedule content sync after native handling for complex structures
        setTimeout(() => {
          const sel = window.getSelection();
          const el = sel && sel.rangeCount ?
            (sel.getRangeAt(0).startContainer.nodeType === 1
              ? sel.getRangeAt(0).startContainer
              : sel.getRangeAt(0).startContainer.parentElement) : null;
          const isInComplexStructure = el?.closest('table, tr, td, th');
          if (isInComplexStructure) {
            syncAndNotify();
          }
        }, 0);
      }
      if (inputType === "insertLineBreak") {
        e.preventDefault();
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode("\n"));
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        debouncedPaginateInput();
      }
    },
    [handlePaste, handleEnter, debouncedPaginateInput]
  );

  const handleKeyDown = useCallback(
    (event) => {
      // Handle image deletion first
      if (imagePasteHandlerRef.current) {
        const imageDeleted = imagePasteHandlerRef.current.handleImageDeletion(event);
        if (imageDeleted) return;
      }

      if ((event.key === "Backspace" || event.key === "Delete")) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount && !sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const startHost = (range.startContainer.nodeType === Node.ELEMENT_NODE
            ? range.startContainer
            : range.startContainer.parentElement
          )?.closest(".page-content");
          const endHost = (range.endContainer.nodeType === Node.ELEMENT_NODE
            ? range.endContainer
            : range.endContainer.parentElement
          )?.closest(".page-content");

          if (startHost && endHost && startHost !== endHost) {
            event.preventDefault();
            const handled = deleteAcrossHosts();
            if (handled) return;
          }
        }
      }

      if (event.key === "Enter" && !event.shiftKey) {
        // Try custom handling first
        const handled = handleEnter();
        if (handled) {
          // Our custom handler processed the Enter key
          event.preventDefault();
          return;
        }
        // If not handled, allow native browser behavior for complex content
        // (like tables, where browsers naturally handle Enter key for line breaks)
        // Schedule content sync after native handling for complex structures
        setTimeout(() => {
          const sel = window.getSelection();
          const el = sel && sel.rangeCount ?
            (sel.getRangeAt(0).startContainer.nodeType === 1
              ? sel.getRangeAt(0).startContainer
              : sel.getRangeAt(0).startContainer.parentElement) : null;
          const isInComplexStructure = el?.closest('table, tr, td, th');
          if (isInComplexStructure) {
            syncAndNotify();
          }
        }, 0);
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        (event.key === "a" || event.key === "A")
      ) {
        event.preventDefault();
        const root = pagesContainerRef.current;
        if (!root) return;
        const blocks = root.querySelectorAll(".page-content [data-block-id]");
        if (blocks.length === 0) return;
        const first = blocks[0];
        const last = blocks[blocks.length - 1];

        const firstTextNode = (n) => {
          let node = n;
          while (node && node.firstChild) node = node.firstChild;
          return node || n;
        };
        const lastTextNode = (n) => {
          let node = n;
          while (node && node.lastChild) node = node.lastChild;
          return node || n;
        };

        const startNode = firstTextNode(first);
        const endNode = lastTextNode(last);

        const range = document.createRange();
        range.setStart(startNode, 0);
        const endOffset =
          endNode.nodeType === Node.TEXT_NODE
            ? endNode.textContent.length
            : endNode.childNodes?.length || 0;
        range.setEnd(endNode, endOffset);

        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);

        const startHost = first.closest(".page-content");
        if (startHost && startHost.focus) startHost.focus();
      }
    },
    [handleEnter, deleteAcrossHosts]
  );

  // -------- image event listeners --------
  useEffect(() => {
    if (!imagePasteHandlerRef.current) return;
    
    const cleanup = imagePasteHandlerRef.current.setupImageEventListeners();
    return cleanup;
  }, []);

  // -------- layout reactions --------
  useEffect(() => {
    const onResize = () => {
      (pagesContainerRef.current?.querySelectorAll(".page") || []).forEach(
        (p) => {
          const size = (paperSize || "A4").toLowerCase();
          let widthMm = 210;
          let heightMm = 297;
          if (size === "letter") {
            widthMm = 216;
            heightMm = 279;
          }
          if (size === "legal") {
            widthMm = 216;
            heightMm = 356;
          }
          const isLandscape = orientation === "landscape";
          const w = isLandscape ? heightMm : widthMm;
          const h = isLandscape ? widthMm : heightMm;
          p.style.width = `${w}mm`;
          p.style.minHeight = `${h}mm`;
          p.style.maxHeight = `${h}mm`;
        }
      );
      sizeAllPages();
      schedulePaginateRef.current();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [orientation, paperSize, sizeAllPages]);

  useEffect(() => {
    (pagesContainerRef.current?.querySelectorAll(".page") || []).forEach((p) => {
      p.classList.remove("portrait", "landscape");
      p.classList.add(orientation);

      const size = (paperSize || "A4").toLowerCase();
      let widthMm = 210;
      let heightMm = 297;
      if (size === "letter") {
        widthMm = 216;
        heightMm = 279;
      }
      if (size === "legal") {
        widthMm = 216;
        heightMm = 356;
      }
      const isLandscape = orientation === "landscape";
      const w = isLandscape ? heightMm : widthMm;
      const h = isLandscape ? widthMm : heightMm;
      p.style.width = `${w}mm`;
      p.style.minHeight = `${h}mm`;
      p.style.maxHeight = `${h}mm`;
    });
    sizeAllPages();
    schedulePaginateRef.current();
  }, [orientation, paperSize, sizeAllPages]);

  useEffect(() => {
    return () => {
      if (paginationTimeoutRef.current) clearTimeout(paginationTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    const onEsc = (e) => {
      if (e.key === "Escape" && isFullScreen) setIsFullScreen(false);
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [isFullScreen]);

  return (
    <div
      className={`template-container ${isFullScreen ? "full-screen-mode" : ""}`}
      style={{ display: "flex", flexDirection: "column" }}
    >
      <Toolbar
        paperSize={paperSize}
        setPaperSize={setPaperSize}
        user={user}
        isFullScreen={isFullScreen}
        toggleFullScreen={() => setIsFullScreen((v) => !v)}
        orientation={orientation}
        setOrientation={setOrientation}
      />
      <div className="main-container">
        <TOCComponent isFullScreen={isFullScreen} />
        <div className="content-container">
          <div className="editor-container" onClick={() => {}}>
            <div
              ref={pagesContainerRef}
              className="document-renderer"
              onBeforeInput={handleBeforeInput}
              onInput={syncAndNotify}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
            />
            <HeaderFooterManager
              containerRef={pagesContainerRef}
              docId={"template-editor"}
              options={{
                pageSelector: ".page",
                headerSelector: ".page-header",
                footerSelector: ".page-footer",
                footerEditSelector: ".page-footer .footer-left, .page-footer",
                pageNumSelector: ".page-footer [data-page-num]",
                injectStyles: true,
              }}
            />
            <div className="page-counter-chip">
              Page {currentPage} of {pageCount}
            </div>
          </div>

          <FloatingToolbar />
          <RightRail />
        </div>
      </div>

      {isFullScreen && (
        <button
          className="toc-toggle-button"
          onClick={() => setSidebarWidth(sidebarWidth === 0 ? 200 : 0)}
        >
          <i className={`bi bi-${sidebarWidth > 0 ? "x" : "list"}`}></i>
        </button>
      )}
    </div>
  );
};

export default TemplateEditor;
