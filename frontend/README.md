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
import HeaderFooterManager from "../../../../../Editor/HeaderFooterManager";

const LOCKED_STYLE =
  "background:#f7f7f9;border-left:3px solid #d0d4da;cursor:not-allowed;user-select:none;";

function mountReact(Node, element, props) {
  let root = element.__reactRoot;
  if (!root) {
    root = ReactDOM.createRoot(element);
    element.__reactRoot = root;
  }
  root.render(<Node {...props} />);
}

const TemplateEditor = ({ user, initialContent, onContentChange }) => {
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

  const savedSelectionRef = useRef(null);

  const isPaginatingRef = useRef(false);
  const paginateQueuedRef = useRef(false);
  const paginationTimeoutRef = useRef(null);

  const isProgrammaticChangeRef = useRef(false);

  // refs to avoid TDZ when functions capture each other
  const schedulePaginateRef = useRef(() => {});
  const renderFreshFromEngineRef = useRef(() => {});

  const [pagesState, setPagesState] = useState([
    {
      id: uuidv4(),
      header: { id: uuidv4(), type: "locked", content: "" },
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

  const getContentHeight = useCallback((page) => {
    const pageHeight = page.offsetHeight;
    const logoStrip = page.querySelector(".page-logo-strip");
    const logoH = logoStrip ? logoStrip.offsetHeight : 0;
    const header = page.querySelector(".page-header");
    const headerH = header ? header.offsetHeight : 0;
    const footer = page.querySelector(".page-footer");
    const footerH = footer ? footer.offsetHeight : 0;
    const content = page.querySelector(".page-content");
    const cs = getComputedStyle(content);
    const vpad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    return pageHeight - logoH - headerH - footerH - vpad;
  }, []);

  const sizePageContent = useCallback(
    (pageEl) => {
      if (!pageEl) return;
      const content = pageEl.querySelector(".page-content");
      if (!content) return;
      pageEl.getBoundingClientRect();
      const max = getContentHeight(pageEl);
      content.style.boxSizing = "border-box";
      content.style.height = `${max}px`;
      content.style.maxHeight = `${max}px`;
      content.style.overflow = "hidden";
    },
    [getContentHeight]
  );

  const sizeAllPages = useCallback(() => {
    (pagesContainerRef.current?.querySelectorAll(".page") || []).forEach(
      sizePageContent
    );
  }, [sizePageContent]);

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

  const createPage = useCallback(
    (index, snapshot) => {
      const page = document.createElement("div");
      page.className = `page ${paperSize.toLowerCase()} ${orientation}`;
      page.dataset.pageIndex = `Page ${index} of ${index}`;

      // Logo strip with React mount (only place we render React inside pages)
      const logoStrip = document.createElement("div");
      logoStrip.className = "page-logo-strip";
      logoStrip.style.minHeight = "64px";
      logoStrip.style.padding = "6px 8px";
      const logoMount = document.createElement("div");
      logoMount.className = "logo-mount";
      logoStrip.appendChild(logoMount);

      // Header (padded)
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

      // Content
      const content = document.createElement("div");
      content.className = "page-content";
      content.contentEditable = "true";
      content.setAttribute("data-page", index);

      // Footer (padded)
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

      // Assemble
      page.appendChild(logoStrip);
      page.appendChild(header);
      page.appendChild(content);
      page.appendChild(footer);

      sizePageContent(page);

      // Mount your existing logo uploader (isolated React root)
      mountReact(HeaderLogoUpload, logoMount, {
        pageId: snapshot?.id || `page-${index}`,
        header: snapshot?.header || { content: "" },
        onLogoUpload: (logoData) => {
          const { file, preview, width, height } = logoData;
          setPagesState((prev) => {
            const p = [...prev];
            const idx = Math.max(0, index - 1);
            if (p[idx])
              p[idx] = {
                ...p[idx],
                header: { ...p[idx].header, logo: { preview, width, height } },
                headerLogoFile: file,
              };
            return p;
          });
          setTimeout(() => schedulePaginateRef.current(), 0);
        },
        onLogoRemove: () => {
          setPagesState((prev) => {
            const p = [...prev];
            const idx = Math.max(0, index - 1);
            if (p[idx])
              p[idx] = {
                ...p[idx],
                header: { ...p[idx].header, logo: null },
                headerLogoFile: null,
              };
            return p;
          });
          setTimeout(() => schedulePaginateRef.current(), 0);
        },
      });

      return page;
    },
    [orientation, paperSize, sizePageContent]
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
      page = createPage(1, snapshot);
      container.appendChild(page);
    }
    return page;
  };

  const schedulePaginate = useCallback(() => {
    if (isPaginatingRef.current) {
      paginateQueuedRef.current = true;
      return;
    }
    normalizePageContentStructure();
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
        if (currentContent.scrollHeight > currentContent.clientHeight) {
          currentContent.removeChild(el);
          const newIndex = pages.length + 1;
          const snapshot = pagesState[newIndex - 1] || {
            id: uuidv4(),
            header: { content: "" },
            footer: { content: "" },
          };
          const newPage = createPage(newIndex, snapshot);
          container.appendChild(newPage);
          pages.push(newPage);
          currentContent = newPage.querySelector(".page-content");
          currentContent.appendChild(el);
        }
      }

      const allPages = Array.from(container.querySelectorAll(".page"));
      for (let i = allPages.length - 1; i >= 1; i--) {
        const pg = allPages[i];
        const hasBlock = pg.querySelector(".page-content [data-block-id]");
        const text = (pg.querySelector(".page-content")?.textContent || "").trim();
        if (!hasBlock && !text) pg.remove();
      }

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

      isPaginatingRef.current = false;
      if (paginateQueuedRef.current) {
        paginateQueuedRef.current = false;
        schedulePaginate();
      }
    });
  }, [createPage, normalizePageContentStructure, pagesState, sizeAllPages]);

  // expose current fn via ref for other places
  useEffect(() => {
    schedulePaginateRef.current = schedulePaginate;
  }, [schedulePaginate]);

  const renderFreshFromEngine = useCallback(() => {
    if (!pagesContainerRef.current) return;
    isProgrammaticChangeRef.current = true;
    clearPages();
    const firstPage = ensureOnePage();
    const firstContent = firstPage.querySelector(".page-content");
    firstContent.innerHTML = documentEngineRef.current.toHTML();

    // apply locked visuals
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
    requestAnimationFrame(() => {
      isProgrammaticChangeRef.current = false;
    });
  }, [sizePageContent]);

  useEffect(() => {
    renderFreshFromEngineRef.current = renderFreshFromEngine;
  }, [renderFreshFromEngine]);

  // Initial load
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
        setPagesState((prev) => {
          const p = [...prev];
          p[0] = {
            ...(p[0] || { id: uuidv4(), header: {}, footer: {} }),
            headerLogoFile: initialContent.headerLogoFile,
            header: {
              ...(p[0]?.header || {}),
              logo: {
                preview: URL.createObjectURL(initialContent.headerLogoFile),
                width: 100,
                height: 60,
              },
            },
          };
          return p;
        });
      }

      renderFreshFromEngine();
      updateTOC();
    }
  }, [initialContent, renderFreshFromEngine, updateTOC]);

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
        onContentChange?.({
          content: html,
          paperSize,
          lastModified: new Date().toISOString(),
        });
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
                    !s.startsWith("border-left") &&
                    !s.startsWith("cursor") &&
                    !s.startsWith("user-select")
                )
                .join(";");
              el.setAttribute("style", style);
            }
          });
        debouncedPaginate();
      }
    );
  }, [onContentChange, paperSize, updateTOC, debouncedPaginate]);

  // 🔒 Lock / unlock — now re-renders WHOLE doc then paginates (works on any page)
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
    if (!range || sel.isCollapsed) return;

    // Keep engine in sync first
    if (contentChangeHandlerRef.current && pagesContainerRef.current) {
      contentChangeHandlerRef.current.syncDOMToBlocks(pagesContainerRef.current);
    }

    let containerNode = range.commonAncestorContainer;
    if (containerNode.nodeType === Node.TEXT_NODE)
      containerNode = containerNode.parentNode;

    const blockElement = containerNode.closest("[data-block-id]");
    if (!blockElement) return;

    const blockId = blockElement.getAttribute("data-block-id");
    const engine = documentEngineRef.current;
    const block = engine.getBlock(blockId);
    if (!block) return;

    // Compute selection offsets within the block
    const blockText = blockElement.textContent || "";
    const preRange = document.createRange();
    preRange.selectNodeContents(blockElement);
    preRange.setEnd(range.startContainer, range.startOffset);
    const selectionStart = preRange.toString().length;

    const preRangeEnd = document.createRange();
    preRangeEnd.selectNodeContents(blockElement);
    preRangeEnd.setEnd(range.endContainer, range.endOffset);
    const selectionEnd = preRangeEnd.toString().length;

    if (selectionStart === selectionEnd) return;

    const beforeText = blockText.slice(0, selectionStart);
    const selectedPart = blockText.slice(selectionStart, selectionEnd);
    const afterText = blockText.slice(selectionEnd);

    const currentPage = engine.getCurrentPage(); // engine holds the single ordered list
    const blockIndex = currentPage.blocks.findIndex((b) => b.id === blockId);
    if (blockIndex === -1) return;

    const isCurrentlyLocked = !!block.locked;
    const newLockState = !isCurrentlyLocked;

    const newBlocks = [];
    if (beforeText.trim()) {
      const beforeBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, beforeText);
      beforeBlock.locked = isCurrentlyLocked;
      newBlocks.push(beforeBlock);
    }
    const selectedBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, selectedPart);
    selectedBlock.locked = newLockState;
    newBlocks.push(selectedBlock);
    if (afterText.trim()) {
      const afterBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, afterText);
      afterBlock.locked = isCurrentlyLocked;
      newBlocks.push(afterBlock);
    }

    currentPage.blocks.splice(blockIndex, 1, ...newBlocks);

    // 👉 Re-render WHOLE document then paginate (fixes “only first page” issue)
    renderFreshFromEngineRef.current();

    // Clear selection
    const s = window.getSelection();
    s.removeAllRanges();

    // Notify parent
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
    onContentChange,
    showFloatingElements: true,
    handleMakeEditable,
  });
  const { FloatingToolbar, RightRail } = commentEditSystem;

  const handleEnter = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    let el =
      range.startContainer.nodeType === 1
        ? range.startContainer
        : range.startContainer.parentElement;
    const blockEl = el?.closest?.("[data-block-id]");
    if (!blockEl) return;

    const blockId = blockEl.getAttribute("data-block-id");
    const engine = documentEngineRef.current;
    const block = engine.getBlock(blockId);
    if (!block) return;

    const textTypes = new Set([
      BLOCK_TYPES.PARAGRAPH,
      BLOCK_TYPES.HEADING,
      BLOCK_TYPES.QUOTE,
      BLOCK_TYPES.CODE,
    ]);
    if (!textTypes.has(block.type)) return;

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

    // Minimal DOM updates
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

  const handlePaste = useCallback(
    async (event) => {
      event.preventDefault();
      const targetContent =
        getActivePageContent() ||
        ensureOnePage()?.querySelector(".page-content");
      if (!targetContent || !pasteHandlerRef.current) return;

      await pasteHandlerRef.current.handlePaste(event, targetContent);

      setTimeout(() => {
        syncAndNotify();
        schedulePaginateRef.current();
      }, 0);
    },
    [getActivePageContent, syncAndNotify]
  );

  const handleBeforeInput = useCallback(
    (e) => {
      if (e.inputType === "insertFromPaste") {
        e.preventDefault();
        handlePaste(e);
        return;
      }
      if (e.inputType === "insertParagraph") {
        e.preventDefault();
        handleEnter();
        return;
      }
      if (e.inputType === "insertLineBreak") {
        e.preventDefault();
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode("\n"));
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        debouncedPaginate();
      }
    },
    [handlePaste, handleEnter, debouncedPaginate]
  );

  const handleKeyDown = useCallback(
    (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleEnter();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === "a" || event.key === "A")) {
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
        const endOffset =
          endNode.nodeType === Node.TEXT_NODE
            ? endNode.textContent.length
            : endNode.childNodes?.length || 0;
        range.setEnd(endNode, endOffset);

        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    },
    [handleEnter]
  );

  useEffect(() => {
    const onResize = () => {
      sizeAllPages();
      schedulePaginateRef.current();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [sizeAllPages]);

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
