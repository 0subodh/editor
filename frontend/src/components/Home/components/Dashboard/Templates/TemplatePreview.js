import React, { useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from "react-dom/client";
import axios from 'axios';
import './CommentsSuggestionsFixes.css';
import { socket } from '../../../../../utils/SocketProvider';
import { 
  Button, 
  Tabs, 
  Card, 
  Descriptions, 
  Tag, 
  Spin, 
  Alert, 
  Typography, 
  Input, 
  Form, 
  Table, 
  Avatar,
  Tooltip,
  Empty,
  Modal,
  Space,
  Divider,
  Badge
} from 'antd';
import {
  FileTextOutlined,
  FileSearchOutlined,
  HighlightOutlined,
  CloseOutlined,
  CommentOutlined,
  BulbOutlined,
  DeleteOutlined,
  ArrowLeftOutlined,
  CheckOutlined,
  SendOutlined,
  ReplyArrowIcon,
  UserOutlined,
  CloseCircleOutlined
} from '@ant-design/icons';
import { debounce } from 'lodash';
import PropTypes from 'prop-types';
import { v4 as uuidv4 } from "uuid";
import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap-icons/font/bootstrap-icons.css";

// Import TemplateEditor components
import { Toolbar } from "./TemplateEditor/components/Toolbar";
import useTableOfContents from "./TemplateEditor/components/TOC";
import CommentEditSystem from "./TemplateEditor/CommentEditSystem";
import HeaderLogoUpload from "./TemplateEditor/components/HeaderLogoUpload";

// Import DocumentEngine and related handlers
import {
  DocumentEngine,
  ContentChangeHandler,
  BLOCK_TYPES,
} from "../../../../Editor/DocumentEngine";
import {
  PasteHandler,
  HTMLToBlocksParser,
} from "../../../../Editor/PasteHandler";
import ImagePasteHandler from "../../../../Editor/ImagePasteHandler";
import HeaderFooterManager from "../../../../Editor/HeaderFooterManager";

// Auth helpers to locate token and build headers consistently
const getAuthToken = () => {
  try {
    const keys = ['accessToken','access_token','token','jwt','authToken','authorization'];
    for (const k of keys) {
      const v = localStorage.getItem(k);
      if (v) return v;
    }
    const cookieMatch = document.cookie.match(/(?:^|; )(?:(?:accessToken|access_token|token|jwt)=)([^;]+)/);
    if (cookieMatch) return decodeURIComponent(cookieMatch[1]);
  } catch (e) {
    console.warn('getAuthToken error', e);
  }
  return null;
};

const getAuthHeaders = () => {
  const token = getAuthToken();
  if (!token) return null;
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
};

// Locked visuals for comment/suggestion system
const LOCKED_STYLE = "background:#f7f7f9;border-left:3px solid #d0d4da;";

function mountReact(Node, element, props) {
  let root = element.__reactRoot;
  if (!root) {
    root = ReactDOM.createRoot(element);
    element.__reactRoot = root;
  }
  root.render(<Node {...props} />);
}

const { TabPane } = Tabs;
const { Text, Paragraph } = Typography;

// Helper functions moved outside component to prevent infinite loops
const parseJsonSafe = (value, fallback = {}) => {
  try {
    if (!value) return fallback;
    if (typeof value === 'object') return value;
    
    // First try to parse as JSON
    const parsed = JSON.parse(value);
    return parsed;
  } catch (error) {
    // If it's a string that starts with HTML tags, it's likely malformed data (pure HTML instead of JSON)
    if (typeof value === 'string' && value.trim().startsWith('<') && !value.trim().startsWith('{')) {
      console.warn('⚠️ parseJsonSafe - received pure HTML instead of JSON:', value.substring(0, 100) + '...');
      return fallback;
    }
    
    console.warn('⚠️ parseJsonSafe - JSON parse failed:', error.message, 'value:', typeof value === 'string' ? value.substring(0, 100) + '...' : value);
    return fallback;
  }
};

// Enhanced extraction to handle both CreateTemplate and legacy formats
const extractCommentsPayload = (tpl) => {
  console.log('🔍 Extracting template data for:', tpl?.name || 'Unknown Template');
  
  let commentsData = {};
  let allComments = [];
  let allSuggestions = [];
  
  // Try new structure first (separate comments field)
  const separateCommentsData = parseJsonSafe(tpl.comments, {});
  
  if (separateCommentsData.content || separateCommentsData.comments || separateCommentsData.suggestions) {
    commentsData = separateCommentsData;
    console.log('📝 Using separate comments field structure');
  } else {
    // Try content field structure
    const contentData = parseJsonSafe(tpl.content, {});
    if (contentData.comments || contentData.suggestions) {
      commentsData = contentData;
      console.log('📝 Using content field structure for comments/suggestions');
    } else {
      console.log('📝 No structured comments/suggestions found, checking raw content');
      commentsData = { content: tpl.content || '' };
    }
  }
  
  // Normalize comments array
  if (Array.isArray(commentsData.comments)) {
    allComments = commentsData.comments.map(comment => ({
      ...comment,
      // Ensure all required fields exist
      id: comment.id || `comment-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      user: comment.user || comment.author || 'Unknown User',
      email: comment.email || comment.userEmail || '',
      text: comment.text || comment.content || '',
      timestamp: comment.timestamp || new Date().toISOString(),
      highlightedText: comment.highlightedText || comment.selectedText || null,
      fragmentId: comment.fragmentId || comment.id,
      avatar: comment.avatar || null,
      status: comment.status || 'open',
      replies: Array.isArray(comment.replies) ? comment.replies : [],
      type: comment.type || 'comment'
    }));
  }
  
  // Normalize suggestions array  
  if (Array.isArray(commentsData.suggestions)) {
    allSuggestions = commentsData.suggestions.map(suggestion => ({
      ...suggestion,
      // Ensure all required fields exist
      id: suggestion.id || `suggestion-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      user: suggestion.user || suggestion.author || 'Unknown User',
      email: suggestion.email || suggestion.userEmail || '',
      text: suggestion.text || suggestion.content || '',
      timestamp: suggestion.timestamp || new Date().toISOString(),
      highlightedText: suggestion.highlightedText || suggestion.selectedText || null,
      fragmentId: suggestion.fragmentId || suggestion.id,
      avatar: suggestion.avatar || null,
      status: suggestion.status || 'pending',
      replies: Array.isArray(suggestion.replies) ? suggestion.replies : [],
      type: suggestion.type || 'suggestededit'
    }));
  }
  
  // Enhanced content extraction with fallback priority
  let finalContent = '';
  
  // Priority 1: Content from comments structure (most recent)
  if (commentsData.content) {
    finalContent = commentsData.content;
    console.log('📝 Using content from comments structure');
  }
  // Priority 2: Direct content field
  else if (tpl.content) {
    // Check if it's JSON or raw HTML
    if (typeof tpl.content === 'string' && tpl.content.trim().startsWith('{')) {
      try {
        const contentJson = JSON.parse(tpl.content);
        finalContent = contentJson.content || tpl.content;
        console.log('📝 Using parsed content from content field');
      } catch (e) {
        finalContent = tpl.content;
        console.log('📝 Using raw content from content field');
      }
    } else {
      finalContent = tpl.content;
      console.log('📝 Using raw content from content field');
    }
  }
  // Priority 3: Empty content
  else {
    finalContent = '';
    console.log('📝 No content found, using empty string');
  }
  
  const result = {
    contentHtml: finalContent,
    comments: allComments,
    suggestions: allSuggestions
  };
  
  console.log('✅ Extracted and normalized:', {
    contentLength: result.contentHtml.length,
    commentsCount: result.comments.length,
    suggestionsCount: result.suggestions.length,
    sampleComment: result.comments[0] || null,
    sampleSuggestion: result.suggestions[0] || null
  });
  
  return result;
};

const TemplatePreview = ({ 
  template, 
  categories, 
  users,
  departments,
  currentUser,
  onCancel 
}) => {
  // Template metadata state
  const [loading, setLoading] = useState(false);
  // Initialize parsedTemplate with a minimal fallback so the editor mounts immediately
  const [parsedTemplate, setParsedTemplate] = useState(() => {
    if (template) {
      // keep a shallow copy so dependent effects can run right away
      return {
        ...template,
        contentHtml: template.content || template.contentHtml || ''
      };
    }
    // fallback object to show editor immediately (mirror CreateTemplate initial UI)
    return {
      id: null,
      template_id: null,
      status: 'pending_review',
      contentHtml: '',
      template_approvers: { reviewers: [], approvers: [] },
      lockedElements: {},
      includeTableOfContents: false,
      allowAttachments: false
    };
  });
  
  // Comment/Suggestion system (preserving original TemplatePreview functionality)
  const [comments, setComments] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [showComments, setShowComments] = useState(true);
  const [activeCommentId, setActiveCommentId] = useState(null);
  const [activeSuggestionId, setActiveSuggestionId] = useState(null);
  
  // Template Editor-style states
  const [templateComments, setTemplateComments] = useState([]);
  const [templateSuggestions, setTemplateSuggestions] = useState([]);
  const [paperSize, setPaperSize] = useState("A4");
  const [orientation, setOrientation] = useState("portrait");
  const [sidebarWidth, setSidebarWidth] = useState(200);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  
  // Document engine and handlers
  const pagesContainerRef = useRef(null);
  const documentEngineRef = useRef(new DocumentEngine());
  const pasteHandlerRef = useRef(null);
  const contentChangeHandlerRef = useRef(null);
  const imagePasteHandlerRef = useRef(null);
  const savedSelectionRef = useRef(null);
  
  // Pagination control
  const isPaginatingRef = useRef(false);
  const paginateQueuedRef = useRef(false);
  const paginationTimeoutRef = useRef(null);
  const isProgrammaticChangeRef = useRef(false);
  
  // Function refs for callbacks
  const schedulePaginateRef = useRef(() => {});
  const renderFreshFromEngineRef = useRef(() => {});
  const getContentHeightRef = useRef(() => 0);
  
  // Page state management
  const [pagesState, setPagesState] = useState([
    {
      id: uuidv4(),
      header: { id: uuidv4(), type: "locked", content: "", logo: null },
      footer: { id: uuidv4(), type: "locked", content: "Footer Text" },
      headerLogoFile: null,
    },
  ]);
  
  // Legacy comment/suggestion modal states (for TemplatePreview UI)
  const [isAddingComment, setIsAddingComment] = useState(false);
  const [isAddingSuggestion, setIsAddingSuggestion] = useState(false);
  const [showChoiceModal, setShowChoiceModal] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const [commentText, setCommentText] = useState("");
  const [suggestionText, setSuggestionText] = useState("");
  const [selectedFragment, setSelectedFragment] = useState("");
  const [commentPosition, setCommentPosition] = useState(null);
  const [isSavingComment, setIsSavingComment] = useState(false);
  const [isSavingSuggestion, setIsSavingSuggestion] = useState(false);
  
  // Reply states
  const [replyingTo, setReplyingTo] = useState(null);
  const [replyToSuggestion, setReplyToSuggestion] = useState(null);
  const [replyText, setReplyText] = useState("");
  const [suggestionReplyText, setSuggestionReplyText] = useState("");
  const [isSavingReply, setIsSavingReply] = useState(false);
  const [isSavingSuggestionReply, setIsSavingSuggestionReply] = useState(false);
  
  // Approval/Review states
  const [isReviewing, setIsReviewing] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectionComment, setRejectionComment] = useState("");
  const [showRejectionModal, setShowRejectionModal] = useState(false);
  
  // Saving state for debounced/manual saves
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedContent, setLastSavedContent] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [savedContent, setSavedContent] = useState("");
  
  // Refs for debounced operations
  const parsedTemplateRef = useRef(null);
  const currentUserRef = useRef(null);
  const lastSavedContentRef = useRef("");
  const contentHtmlRef = useRef("");
  const debouncedSaveRef = useRef(null);
  
  // TOC Component
  const editorRef = useRef(null);
  const { updateTOC, TOCComponent } = useTableOfContents(
    editorRef,
    sidebarWidth,
    setSidebarWidth
  );
  
  // Set editor ref to pages container
  useEffect(() => {
    editorRef.current = pagesContainerRef.current;
  }, []);
  
  // helper: whether editor should be editable right now
  const isEditorEditable = useCallback(() => {
    // while parsedTemplate is not loaded, allow editing to ensure the skeleton/caret is present
    if (!parsedTemplate) return true;
    return parsedTemplate?.status === 'pending_review' || parsedTemplate?.status === 'reviewed';
  }, [parsedTemplate]);
  
  // Initialize document engine and handlers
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

  // Selection change tracking (from TemplateEditor)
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

  // Helper functions for content height calculation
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

  // Logo sync across all pages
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

  // Create a page (DOM only) - exact copy from TemplateEditor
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

      // Header (editable but limited for pending review)
      const header = document.createElement("div");
      header.className = "page-header";
      header.contentEditable = (parsedTemplate?.status === 'pending_review' || parsedTemplate?.status === 'reviewed') ? "false" : "false";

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

      // Content (editable for pending review) - use isEditorEditable() instead of parsedTemplate?.status directly
      const content = document.createElement("div");
      content.className = "page-content";
      content.contentEditable = isEditorEditable() ? "true" : "false";
      content.setAttribute("data-page", index);
      content.tabIndex = 0;

      // Left-align to avoid centered caret on empty hosts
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

      // Assemble page
      page.appendChild(logoStrip);
      page.appendChild(header);
      page.appendChild(content);
      page.appendChild(footer);

      sizePageContent(page);

      // Ensure first block functionality
      const ensureFirstBlock = () => {
        if (content.querySelector("[data-block-id]")) return;

        const engine = documentEngineRef.current;
        const newBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, "");
        engine.addBlock(newBlock);

        const p = document.createElement("p");
        p.setAttribute("data-block-id", newBlock.id);
        // ensure newly created block is editable while initializing
        p.contentEditable = "true";
        p.innerHTML = "<br/>";
        p.style.minHeight = "1.2em";
        content.appendChild(p);

        // Place caret inside the new paragraph
        const r = document.createRange();
        r.setStart(p, 0);
        r.collapse(true);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
        // give the page-content focus to show caret
        try { content.focus(); } catch (_) {}
      };

      if (isEditorEditable()) {
        content.addEventListener("focus", ensureFirstBlock);
        content.addEventListener("mousedown", ensureFirstBlock);
      } else {
        // still attach ensureFirstBlock on initial mount so skeleton is visible,
        // but only once - if later parsedTemplate becomes editable, engine will add blocks
        const onceEnsure = () => {
          ensureFirstBlock();
          content.removeEventListener("focus", onceEnsure);
          content.removeEventListener("mousedown", onceEnsure);
        };
        content.addEventListener("focus", onceEnsure);
        content.addEventListener("mousedown", onceEnsure);
      }

      // Mount upload widget (isolated React) - disabled for pending review
      if (parsedTemplate?.status !== 'pending_review' && parsedTemplate?.status !== 'reviewed') {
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
              if (p[idx]) {
                p[idx] = {
                  ...p[idx],
                  header: { ...(p[idx].header || {}), logo: null },
                  headerLogoFile: null,
                };
              }
              if (idx !== 0 && p[0]) {
                p[0] = {
                  ...p[0],
                  header: { ...(p[0].header || {}), logo: null },
                  headerLogoFile: null,
                };
              }
              return p;
            });
            updateAllLogoImgs(null);
            setTimeout(() => schedulePaginateRef.current(), 0);
          },
        });
      }

      return page;
    },
    [paperSize, orientation, pagesState, sizePageContent, updateAllLogoImgs, isEditorEditable]
  );

  const ensureOnePage = useCallback(() => {
    const container = pagesContainerRef.current;
    if (!container) return null;
    let page = container.querySelector(".page");
    if (!page) {
      const base0 = pagesState[0] || {};
      const inherit = {
        id: uuidv4(),
        header: {
          content: base0.header?.content || "",
          logo: base0.header?.logo || null,
        },
        footer: { content: base0.footer?.content || "" },
      };
      page = createPage(1, pagesState[0] || inherit);
      container.appendChild(page);
    }
    return page;
  }, [createPage, pagesState]);

  // Ensure at least one visible page + a default block exists as soon as the renderer mounts.
  useEffect(() => {
    const initEditorSkeleton = () => {
      try {
        const container = pagesContainerRef.current;
        if (!container) return;

        // Ensure a page element exists
        const firstPage = ensureOnePage();
        if (!firstPage) return;

        // Ensure document engine has at least one block
        const engine = documentEngineRef.current;
        if (!engine.getCurrentPage().blocks || engine.getCurrentPage().blocks.length === 0) {
          const defaultBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, "");
          engine.addBlock(defaultBlock);
        }

        // Ensure DOM has a corresponding block element so the editor is visible
        const pageContent = firstPage.querySelector(".page-content");
        if (pageContent && pageContent.querySelectorAll('[data-block-id]').length === 0) {
          const blk = documentEngineRef.current.getCurrentPage().blocks[0];
          const p = document.createElement("p");
          p.setAttribute("data-block-id", blk.id);
          // use isEditorEditable() to decide contentEditable so during init caret shows
          p.contentEditable = isEditorEditable() ? "true" : "false";
          p.innerHTML = "<br/>";
          p.style.minHeight = "1.2em";
          pageContent.appendChild(p);
        }

        // Size and render immediately so the page is visible
        sizePageContent(firstPage);

        // Ensure page-content is focusable and caret visible
        try { 
          const editable = firstPage.querySelector(".page-content[contenteditable='true']");
          if (editable) {
            editable.setAttribute('tabindex', '0');
            editable.style.caretColor = editable.style.caretColor || '#000';
          }
        } catch (e) {}

        // Render engine DOM (safe to call even if it's already in sync)
        if (renderFreshFromEngineRef.current) renderFreshFromEngineRef.current();
        if (updateTOC) updateTOC();

        // Focus the first editable block so caret is visible immediately
        requestAnimationFrame(() => {
          try {
            const firstEditable = firstPage.querySelector(".page-content[contenteditable='true'] [data-block-id]") 
                                  || firstPage.querySelector(".page-content[contenteditable='true']");
            if (firstEditable) {
              if (firstEditable.focus) firstEditable.focus();
              // place a collapsed caret at start if possible
              const r = document.createRange();
              if (firstEditable.nodeType === Node.ELEMENT_NODE && firstEditable.firstChild) {
                const startNode = firstEditable.firstChild.nodeType === Node.TEXT_NODE ? firstEditable.firstChild : firstEditable;
                r.setStart(startNode, 0);
                r.collapse(true);
                const s = window.getSelection();
                s.removeAllRanges();
                s.addRange(r);
              }
            }
          } catch (err) {
            // ignore focus failures
          }
        });
      } catch (e) {
        console.warn('initEditorSkeleton failed', e);
      }
    };

    // Run on next animation frame and micro-delay to ensure ref is attached
    const id = requestAnimationFrame(() => setTimeout(initEditorSkeleton, 12));
    return () => cancelAnimationFrame(id);
  }, [ensureOnePage, sizePageContent, renderFreshFromEngineRef, updateTOC, isEditorEditable]);

  // Click-to-focus: when container clicked focus first editable block so caret appears
  useEffect(() => {
    const container = pagesContainerRef.current;
    if (!container) return;
    const onClick = (e) => {
      const editableHost = container.querySelector(".page-content[contenteditable='true']");
      if (!editableHost) return;
      // focus the host and try to set caret at click position
      try {
        editableHost.focus();
        const sel = window.getSelection();
        if (sel && sel.rangeCount === 0) {
          const r = document.createRange();
          // put caret at end if no selection
          const last = editableHost.lastChild || editableHost;
          if (last.nodeType === Node.TEXT_NODE) {
            r.setStart(last, last.textContent.length);
          } else {
            r.setStartAfter(last);
          }
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      } catch (err) {
        // ignore
      }
    };
    container.addEventListener('click', onClick);
    return () => container.removeEventListener('click', onClick);
  }, []);
  
  // Socket.io integration (similar to original TemplatePreview)
  useEffect(() => {
    if (!parsedTemplate?.id && !parsedTemplate?.template_id) return;
    
    const templateId = parsedTemplate.id || parsedTemplate.template_id;
    
    console.log('🔌 Connecting to socket for template:', templateId);

    // Join room
    socket.emit('joinTemplateRoom', {
      templateId,
      userId: currentUser?.id,
      userEmail: currentUser?.email,
      userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
      role: currentUser?.role
    });

    // Handle content updates from other users
    const handleContentUpdate = (data) => {
      if (data?.templateId !== templateId) return;
      if (data?.content === undefined) return;

      // Ignore our own emitted content
      if (data.userId === currentUser?.id) {
        console.log('🔄 Ignoring own content update');
        return;
      }

      console.log('📨 Received content update from', data.userName);
      const newContent = data.content || '';
      setContentHtml(newContent);

      // Update document engine with new content
      const engine = documentEngineRef.current;
      engine.getCurrentPage().blocks = [];

      if (newContent.trim() === "") {
        engine.addBlock(engine.createBlock(BLOCK_TYPES.PARAGRAPH, ""));
      } else {
        const parser = new HTMLToBlocksParser(engine);
        const parsedBlocks = parser.parseHTML(newContent);
        parsedBlocks.forEach((b) => engine.addBlock(b));
      }

      renderFreshFromEngineRef.current();
      updateTOC();

      // Show notification
      const notification = document.createElement('div');
      notification.innerHTML = `📝 Content updated by ${data.userName}`;
      notification.style.cssText = `position: fixed; top: 20px; right: 20px; background: #1890ff; color: white; padding: 8px 16px; border-radius: 4px; z-index: 9999; font-size: 14px; box-shadow: 0 2px 8px rgba(0,0,0,0.15);`;
      document.body.appendChild(notification);
      setTimeout(() => { if (notification.parentNode) notification.parentNode.removeChild(notification); }, 3000);
    };

    // Handle user presence updates
    const handleUserPresence = (data) => {
      if (data?.templateId !== templateId || data?.userId === currentUser?.id) return;
      const action = data.action === 'joined' ? 'joined' : 'left';
      const notification = document.createElement('div');
      notification.innerHTML = `👥 ${data.userName} ${action} the template`;
      notification.style.cssText = `position: fixed; top: 60px; right: 20px; background: ${data.action === 'joined' ? '#52c41a' : '#ff4d4f'}; color: white; padding: 6px 12px; border-radius: 4px; z-index: 9998; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.15);`;
      document.body.appendChild(notification);
      setTimeout(() => { if (notification.parentNode) notification.parentNode.removeChild(notification); }, 2000);
    };

    const handleTemplateError = (data) => { console.error('❌ Template collaboration error:', data); };

    socket.on('templateContentUpdate', handleContentUpdate);
    socket.on('userPresence', handleUserPresence);
    socket.on('templateError', handleTemplateError);

    socket.emit('templateUserPresence', {
      templateId,
      userId: currentUser?.id,
      userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
      userEmail: currentUser?.email,
      action: 'joined'
    });

    return () => {
      socket.emit('templateUserPresence', {
        templateId,
        userId: currentUser?.id,
        userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
        userEmail: currentUser?.email,
        action: 'left'
      });
      socket.emit('leaveTemplateRoom', { templateId });
      socket.off('templateContentUpdate', handleContentUpdate);
      socket.off('userPresence', handleUserPresence);
      socket.off('templateError', handleTemplateError);
    };
  }, [parsedTemplate?.id, parsedTemplate?.template_id, currentUser, updateTOC]);

  // Keep refs in sync with latest states
  useEffect(() => { parsedTemplateRef.current = parsedTemplate; }, [parsedTemplate]);
  useEffect(() => { currentUserRef.current = currentUser; }, [currentUser]);
  useEffect(() => { lastSavedContentRef.current = lastSavedContent; }, [lastSavedContent]);
  useEffect(() => { contentHtmlRef.current = contentHtml; }, [contentHtml]);

  // Initialize debounced save function
  useEffect(() => {
    debouncedSaveRef.current = debounce(async (content) => {
      const tpl = parsedTemplateRef.current;
      const user = currentUserRef.current;
      const lastSaved = lastSavedContentRef.current;
      const templateId = tpl?.id || tpl?.template_id;

      try {
        if (!templateId || !content) {
          console.warn('⚠️ Skipping save - missing template ID or content');
          return;
        }
        if (content === lastSaved) return;

        const headers = getAuthHeaders();
        if (!headers) {
          console.warn('No authentication token found for debounced save');
          return;
        }

        setIsSaving(true);
        const response = await axios.put(
          `/api/update_template_content/${templateId}`,
          { content, userId: user?.id, timestamp: Date.now() },
          { headers }
        );

        const success = response?.data?.success ?? (response.status >= 200 && response.status < 300);
        const savedContent = response?.data?.content ?? response?.data?.savedContent ?? content;

        if (success) {
          setLastSavedContent(savedContent);
          console.log('✅ Content saved (debounced)', { templateId, len: savedContent?.length || content.length });
        } else {
          console.error('❌ Save responded with failure:', response?.data);
        }
      } catch (error) {
        console.error('❌ Error saving content (debounced):', error);
      } finally {
        setIsSaving(false);
      }
    }, 1500);

    const handleBeforeUnload = () => {
      try { debouncedSaveRef.current?.flush?.(); } catch (_) {}
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      try { debouncedSaveRef.current?.cancel?.(); } catch (_) {}
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Parse the template data (preserve original functionality)
  useEffect(() => {
    if (!template) return;

    // Do not force `loading=true` here: keep editor visible and mount skeleton immediately.
    
    // Parse required_approvers JSON string to get approvers array
    let approvers = [];
    try {
      approvers = template.required_approvers ? JSON.parse(template.required_approvers) : [];
    } catch (e) {
      console.error("Error parsing approvers:", e);
    }
    
    // Parse template_structure to get locked elements
    let lockedElements = [];
    let includeTableOfContents = false;
    let allowAttachments = false;
    try {
      if (template.template_structure) {
        const structure = JSON.parse(template.template_structure);
        lockedElements = structure.locked_elements || [];
        includeTableOfContents = structure.includeTableOfContents || false;
        allowAttachments = structure.allowAttachments || false;
      }
    } catch (e) {
      console.error("Error parsing template structure:", e);
    }
    
    // Extract comments/suggestions from database with robust parsing
    const extractedData = extractCommentsPayload(template);
    console.log('🔍 Extracted template data:', {
      originalTemplate: template,
      extractedData,
      commentsFound: extractedData.comments?.length || 0,
      suggestionsFound: extractedData.suggestions?.length || 0
    });
    
    // Comments and suggestions are now directly in the correct format
    const transformedComments = extractedData.comments || [];
    const transformedSuggestions = extractedData.suggestions || [];

    // Parse the new template_approvers structure
    let templateApprovers = { reviewers: [], approvers: [] };
    try {
      if (template.template_approvers) {
        templateApprovers = JSON.parse(template.template_approvers);
      }
    } catch (e) {
      console.error("Error parsing template_approvers:", e);
    }
        
    const parsed = {
      ...template,
      approvers,
      template_approvers: templateApprovers,
      lockedElements,
      includeTableOfContents,
      allowAttachments,
      contentHtml: extractedData.contentHtml || '',
      parsedComments: transformedComments || [],
      parsedSuggestions: transformedSuggestions || []
    };
    
    console.log('🎯 Final parsed template:', {
      parsed,
      commentsToSet: transformedComments?.length || 0,
      suggestionsToSet: transformedSuggestions?.length || 0
    });
    
    setParsedTemplate(parsed);
    setContentHtml(extractedData.contentHtml || '');
    setComments(transformedComments || []);
    setSuggestions(transformedSuggestions || []);
    
    setTimeout(() => setLoading(false), 300);
  }, [template]);

  // Load the latest saved content from backend on initial load
  useEffect(() => {
    const loadSavedContent = async () => {
      const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
      if (!templateId) return;
      try {
        const headers = getAuthHeaders() || {};
        const response = await axios.get(`/api/get_template_content/${templateId}`, { headers });
        const loaded = response.data?.content ?? response.data?.template?.content ?? response.data?.savedContent ?? '';
        if (loaded !== '') {
          setContentHtml(loaded);
          setLastSavedContent(loaded);
          
          // Initialize document engine with loaded content
          const engine = documentEngineRef.current;
          engine.getCurrentPage().blocks = [];

          if (loaded.trim() === "") {
            engine.addBlock(engine.createBlock(BLOCK_TYPES.PARAGRAPH, ""));
          } else {
            const parser = new HTMLToBlocksParser(engine);
            const parsedBlocks = parser.parseHTML(loaded);
            parsedBlocks.forEach((b) => engine.addBlock(b));
          }

          renderFreshFromEngineRef.current();
          updateTOC();
        }
      } catch (error) {
        console.error('Error loading saved content:', error);
      }
    };
    loadSavedContent();
  }, [parsedTemplate?.id, parsedTemplate?.template_id, updateTOC]);

  // Initial content load effect
  useEffect(() => {
    if (pagesContainerRef.current && parsedTemplate?.contentHtml !== undefined) {
      console.log('🔄 Initial content load triggered', { 
        hasContainer: !!pagesContainerRef.current,
        contentLength: parsedTemplate.contentHtml?.length || 0,
        status: parsedTemplate.status
      });
      
      const engine = documentEngineRef.current;
      engine.getCurrentPage().blocks = [];

      if (parsedTemplate.contentHtml.trim() === "") {
        engine.addBlock(engine.createBlock(BLOCK_TYPES.PARAGRAPH, ""));
      } else {
        const parser = new HTMLToBlocksParser(engine);
        const parsedBlocks = parser.parseHTML(parsedTemplate.contentHtml);
        parsedBlocks.forEach((b) => engine.addBlock(b));
      }

      // Ensure page exists first, then render content
      setTimeout(() => {
        ensureOnePage();
        renderFreshFromEngineRef.current();
        updateAllLogoImgs(pagesState[0]?.header?.logo || null);
        updateTOC();
      }, 100);
    }
  }, [parsedTemplate?.contentHtml, parsedTemplate?.status, updateTOC, updateAllLogoImgs, pagesState, ensureOnePage]);

  // Utility function for cross-host selection/delete (from TemplateEditor)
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

  // Pagination function (adapted from TemplateEditor)
  const schedulePaginate = useCallback(() => {
    if (isPaginatingRef.current) {
      paginateQueuedRef.current = true;
      return;
    }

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
      
      // Fix content positioning on all pages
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

      isPaginatingRef.current = false;

      // Handle queued paginations
      if (paginateQueuedRef.current) {
        paginateQueuedRef.current = false;
        setTimeout(() => schedulePaginateRef.current(), 0);
      }

      // Restore caret
      requestAnimationFrame(() => {
        if (savedCaret) {
          const el = pagesContainerRef.current?.querySelector(
            `[data-block-id="${savedCaret.blockId}"]`
          );
          if (el) {
            let remaining = savedCaret.pos;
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
    });
  }, [ensureOnePage, sizeAllPages, sizePageContent, createPage, pagesState, getBlockAndOffset]);

  // Set schedule paginate ref
  useEffect(() => {
    schedulePaginateRef.current = schedulePaginate;
  }, [schedulePaginate]);

  // Render fresh from engine (from TemplateEditor)
  const renderFreshFromEngine = useCallback(() => {
    const saved = savedSelectionRef.current;
    isProgrammaticChangeRef.current = true;
    const container = pagesContainerRef.current;
    if (!container) return;

    console.log('🔄 renderFreshFromEngine called');
    
    // Clear container but ensure we have at least one page
    container.innerHTML = "";
    const firstPage = ensureOnePage();
    if (!firstPage) {
      console.error('❌ Could not ensure first page exists');
      return;
    }
    
    const pageContent = firstPage.querySelector('.page-content');
    if (!pageContent) {
      console.error('❌ Could not find page content area');
      return;
    }
    
    const engine = documentEngineRef.current;
    const blocks = engine.getCurrentPage().blocks;
    
    console.log('📄 Rendering blocks:', { blockCount: blocks.length, hasContent: blocks.some(b => b.content) });

    // Clear existing content in the page
    pageContent.innerHTML = '';
    
    // Create and append block elements to the page content
    blocks.forEach((block) => {
      const el = document.createElement(block.type === BLOCK_TYPES.HEADING ? "h2" : "p");
      el.setAttribute("data-block-id", block.id);
      el.innerHTML = block.content || "";
      // ensure correct editability according to current template state
      el.contentEditable = isEditorEditable() ? "true" : "false";
      pageContent.appendChild(el);
    });
    
    // If no blocks exist, create a default empty paragraph
    if (blocks.length === 0) {
      const emptyBlock = engine.createBlock(BLOCK_TYPES.PARAGRAPH, "");
      engine.addBlock(emptyBlock);
      
      const el = document.createElement("p");
      el.setAttribute("data-block-id", emptyBlock.id);
      el.contentEditable = isEditorEditable() ? "true" : "false";
      el.innerHTML = "<br/>";
      pageContent.appendChild(el);
    }

    // Size the page properly
    sizePageContent(firstPage);
    
    // Schedule pagination after a brief delay to ensure DOM is ready
    setTimeout(() => {
      schedulePaginateRef.current();
    }, 0);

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
  }, [ensureOnePage, sizePageContent, isEditorEditable]);

  useEffect(() => {
    renderFreshFromEngineRef.current = renderFreshFromEngine;
  }, [renderFreshFromEngine]);
  

  // Debounced pagination
  const debouncedPaginate = useCallback(() => {
    if (paginationTimeoutRef.current) clearTimeout(paginationTimeoutRef.current);
    paginationTimeoutRef.current = setTimeout(
      () => schedulePaginateRef.current(),
      100
    );
  }, []);

  // Sync and notify (adapted from TemplateEditor to work with TemplatePreview)
  const syncAndNotify = useCallback(() => {
    if (isProgrammaticChangeRef.current) return;
    if (!pagesContainerRef.current) return;

    contentChangeHandlerRef.current.handleContentChange(
      pagesContainerRef.current,
      () => {
        const html = documentEngineRef.current.toHTML();
        setContentHtml(html);

        // Emit to socket for real-time collaboration
        const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
        if (templateId && socket) {
          socket.emit('templateContentChange', {
            templateId,
            content: html,
            userId: currentUser?.id,
            userEmail: currentUser?.email,
            userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
            timestamp: Date.now()
          });
        }

        // Trigger debounced save
        if (debouncedSaveRef.current) debouncedSaveRef.current(html);

        updateTOC();
        debouncedPaginate();
      }
    );
  }, [parsedTemplate, currentUser, updateTOC, debouncedPaginate]);

  // Manual save function
  const manualSaveContent = async (content = null) => {
    const templateId = parsedTemplate?.id || parsedTemplate?.template_id;
    const toSave = content ?? contentHtml ?? documentEngineRef.current.toHTML();

    try {
      if (!templateId || !toSave) {
        console.warn('⚠️ Cannot save - missing template ID or content');
        return false;
      }

      const headers = getAuthHeaders();
      if (!headers) {
        console.error('No authentication token found');
        return false;
      }

      // Flush any pending debounced save before manual save
      try { debouncedSaveRef.current?.flush?.(); } catch (_) {}
      setIsSaving(true);
      const response = await axios.put(
        `/api/update_template_content/${templateId}`, 
        {
          content: toSave,
          userId: currentUser?.id,
          timestamp: Date.now()
        },
        { headers }
      );

      if (response.data?.success || (response.status >= 200 && response.status < 300)) {
        setLastSavedContent(toSave);
        return true;
      } else {
        throw new Error(response.data.error || 'Save failed');
      }
    } catch (error) {
      console.error('❌ Manual save failed:', error);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  // Keyboard shortcuts
  const handleKeyDown = useCallback(
    (event) => {
      if (parsedTemplate?.status !== 'pending_review' && parsedTemplate?.status !== 'reviewed') return;

      // Handle Enter key
      if (event.key === "Enter" && !event.shiftKey) {
        // Custom enter handling for creating new blocks
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        
        const range = sel.getRangeAt(0);
        let el = range.startContainer.nodeType === 1
          ? range.startContainer
          : range.startContainer.parentElement;
        
        const blockEl = el?.closest?.("[data-block-id]");
        if (!blockEl) return;

        const blockId = blockEl.getAttribute("data-block-id");
        const engine = documentEngineRef.current;
        const block = engine.getBlock(blockId);
        if (!block) return;

        event.preventDefault();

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

        return;
      }

      // Handle Ctrl+A (select all)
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
    [parsedTemplate?.status, syncAndNotify]
  );

  // Paste handler
  const handlePaste = useCallback(
    async (event) => {
      if (parsedTemplate?.status !== 'pending_review' && parsedTemplate?.status !== 'reviewed') return;
      
      event.preventDefault();
      const getActivePageContent = () => {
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
      };

      const targetContent = getActivePageContent() || ensureOnePage()?.querySelector(".page-content");
      if (!targetContent) return;

      let directImageHandled = false;
      
      // First, try handling direct image files
      if (imagePasteHandlerRef.current) {
        directImageHandled = await imagePasteHandlerRef.current.handleImagePaste(
          event.nativeEvent || event,
          targetContent
        );
      }

      // If no direct image was handled, process clipboard content (text/HTML)
      if (!directImageHandled && pasteHandlerRef.current) {
        await pasteHandlerRef.current.handlePaste(
          event.nativeEvent || event,
          targetContent
        );
      }

      // Handle post-paste operations
      setTimeout(() => {
        syncAndNotify();
        schedulePaginateRef.current();
      }, 0);
    },
    [parsedTemplate?.status, syncAndNotify, ensureOnePage]
  );

  // BeforeInput handler
  const handleBeforeInput = useCallback(
    (e) => {
      if (parsedTemplate?.status !== 'pending_review' && parsedTemplate?.status !== 'reviewed') {
        e.preventDefault();
        return;
      }

      const inputType = (e.nativeEvent && e.nativeEvent.inputType) || "";
      if (inputType === "insertFromPaste") {
        e.preventDefault();
        handlePaste(e);
        return;
      }
    },
    [handlePaste, parsedTemplate?.status]
  );

  // Image event listeners
  useEffect(() => {
    if (!imagePasteHandlerRef.current) return;
    
    const cleanup = imagePasteHandlerRef.current.setupImageEventListeners();
    return cleanup;
  }, []);

  // Layout reactions (from TemplateEditor)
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
    // Save current page content before applying orientation changes
    const root = pagesContainerRef.current;
    const preContent = root?.querySelector('.page-content')?.innerHTML || '';

    (root?.querySelectorAll(".page") || []).forEach((p) => {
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

    // Restore saved content after orientation change
    if (root && preContent) {
      const firstContent = root.querySelector('.page-content');
      if (firstContent) firstContent.innerHTML = preContent;
    }

    sizeAllPages();
    schedulePaginateRef.current();
  }, [orientation, paperSize, sizeAllPages]);

  // Save/restore content around orientation changes to prevent loss
  useEffect(() => {
    if (pagesContainerRef.current) {
      const pc = pagesContainerRef.current.querySelector('.page-content');
      setSavedContent(pc ? pc.innerHTML : '');
    }
  }, [orientation]);

  useEffect(() => {
    if (savedContent && pagesContainerRef.current) {
      const pc = pagesContainerRef.current.querySelector('.page-content');
      if (pc && !pc.innerHTML) {
        pc.innerHTML = savedContent;
        schedulePaginateRef.current();
      }
    }
  }, [savedContent]);

  // Cleanup timeouts
  useEffect(() => {
    return () => {
      if (paginationTimeoutRef.current) clearTimeout(paginationTimeoutRef.current);
    };
  }, []);
  

  // Escape key handler
  useEffect(() => {
    const onEsc = (e) => {
      if (e.key === "Escape" && isFullScreen) setIsFullScreen(false);
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [isFullScreen]);

  // Keyboard shortcut for manual save (Ctrl+S)
  useEffect(() => {
    const handleKeyDownGlobal = (e) => {
      if (e.ctrlKey && e.key === 's') {
        e.preventDefault();
        manualSaveContent();
      }
    };
    
    document.addEventListener('keydown', handleKeyDownGlobal);
    return () => document.removeEventListener('keydown', handleKeyDownGlobal);
  }, [parsedTemplate, currentUser]);

  // Original TemplatePreview functions (preserved for backward compatibility)
  
  // Function to create a unique identifier for selected text
  const createTextIdentifier = useCallback((text, context = "") => {
    const cleanText = text.trim().replace(/\s+/g, ' ');
    const timestamp = Date.now();
    const randomId = Math.random().toString(36).substr(2, 9);
    
    return {
      id: `text-${timestamp}-${randomId}`,
      text: cleanText,
      context: context.trim().replace(/\s+/g, ' '),
      timestamp
    };
  }, []);

  // Handle review action (preserved from original)
  const handleReview = async () => {
    setIsReviewing(true);
    
    try {
      const response = await axios.put(`/api/template_review/${parsedTemplate.id || parsedTemplate.template_id}`, {
        userId: currentUser?.id,
        userEmail: currentUser?.email,
        userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
        action: 'review'
      });
      
      // Update template status and reviewers locally
      setParsedTemplate(prev => {
        const updatedReviewers = prev.template_approvers.reviewers.map(reviewer => {
          if (reviewer.email === currentUser?.email) {
            return { ...reviewer, status: 'Reviewed' };
          }
          return reviewer;
        });
        
        const allReviewed = updatedReviewers.every(r => r.status === 'Reviewed');
        
        return {
          ...prev,
          status: allReviewed ? 'reviewed' : 'pending_review',
          template_approvers: {
            ...prev.template_approvers,
            reviewers: updatedReviewers
          }
        };
      });
      
      // Show success message
      Modal.success({
        title: 'Template Reviewed',
        content: 'The template has been successfully marked as reviewed.',
      });
      
    } catch (error) {
      console.error('Error reviewing template:', error);
      Modal.error({
        title: 'Error',
        content: 'Failed to review template. Please try again.',
      });
    } finally {
      setIsReviewing(false);
    }
  };

  // Handle approve action (preserved from original)
  const handleApprove = async () => {
    setIsApproving(true);
    
    try {
      const response = await axios.put(`/api/template_approve/${parsedTemplate.id || parsedTemplate.template_id}`, {
        userId: currentUser?.id,
        userEmail: currentUser?.email,
        userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
        action: 'approve'
      });
      
      // Update template status and approvers locally
      setParsedTemplate(prev => {
        const updatedApprovers = prev.template_approvers.approvers.map(approver => {
          if (approver.email === currentUser?.email) {
            return { ...approver, status: 'Approved' };
          }
          return approver;
        });
        
        const allApproved = updatedApprovers.every(a => a.status === 'Approved');
        
        return {
          ...prev,
          status: allApproved ? 'approved' : 'pending_approval',
          template_approvers: {
            ...prev.template_approvers,
            approvers: updatedApprovers
          }
        };
      });
      
      // Show success message
      Modal.success({
        title: 'Template Approved',
        content: 'The template has been successfully approved.',
      });
      
    } catch (error) {
      console.error('Error approving template:', error);
      Modal.error({
        title: 'Error',
        content: 'Failed to approve template. Please try again.',
      });
    } finally {
      setIsApproving(false);
    }
  };

  // Handle reject action (preserved from original)
  const handleReject = async () => {
    setIsRejecting(true);
    
    try {
      const response = await axios.put(`/api/template_reject/${parsedTemplate.id || parsedTemplate.template_id}`, {
        userId: currentUser?.id,
        userEmail: currentUser?.email,
        userName: `${currentUser?.firstName} ${currentUser?.lastName}`,
        action: 'reject',
        comment: rejectionComment
      });
      
      // Update template status and approvers locally
      setParsedTemplate(prev => {
        const updatedApprovers = prev.template_approvers.approvers.map(approver => {
          if (approver.email === currentUser?.email) {
            return { 
              ...approver, 
              status: 'Rejected',
              comment: rejectionComment
            };
          }
          return approver;
        });
        
        return {
          ...prev,
          status: 'rejected',
          template_approvers: {
            ...prev.template_approvers,
            approvers: updatedApprovers
          }
        };
      });
      
      // Show success message and close modal
      Modal.success({
        title: 'Template Rejected',
        content: 'The template has been rejected with your comments.',
      });
      
      setShowRejectionModal(false);
      setRejectionComment("");
      
    } catch (error) {
      console.error('Error rejecting template:', error);
      Modal.error({
        title: 'Error',
        content: 'Failed to reject template. Please try again.',
      });
    } finally {
      setIsRejecting(false);
    }
  };

  // Utility functions (preserved from original)
  const getTemplateIcon = (template) => {
    const templateName = template?.name || template?.title || "";
    if (templateName.toLowerCase().includes('contract')) {
      return <FileTextOutlined />;
    } else if (templateName.toLowerCase().includes('proposal')) {
      return <FileSearchOutlined />;
    } else {
      return <FileTextOutlined />;
    }
  };

  const getCategoryDetails = (categoryId) => {
    return categories.find(c => c.category_id === categoryId) || {};
  };

  const renderLockedElements = () => {
    if (
      !parsedTemplate?.lockedElements || 
      Object.values(parsedTemplate.lockedElements).filter(isLocked => isLocked).length === 0
    ) {
      return <Text type="secondary">No elements locked</Text>;
    }

    return (
      <ul className="locked-elements-list">
        {Object.entries(parsedTemplate.lockedElements).map(([element, isLocked]) => (
          isLocked && <li key={element}>{element}</li>
        ))}
      </ul>
    );
  };

  const getCurrentUsersToShow = () => {
    if (!parsedTemplate?.template_approvers) return [];
    
    const status = parsedTemplate.status;
    
    if (status === 'pending_review' || status === 'reviewed') {
      return parsedTemplate.template_approvers.reviewers || [];
    } else if (status === 'pending_approval' || status === 'approved' || status === 'rejected') {
      return parsedTemplate.template_approvers.approvers || [];
    }
    
    return [];
  };

  const getCurrentUserRole = () => {
    if (!parsedTemplate?.template_approvers || !currentUser?.email) return null;
    
    const status = parsedTemplate.status;
    
    if (status === 'pending_review' || status === 'reviewed') {
      const reviewer = parsedTemplate.template_approvers.reviewers.find(r => r.email === currentUser.email);
      return reviewer ? { role: 'reviewer', user: reviewer } : null;
    } else if (status === 'pending_approval' || status === 'approved' || status === 'rejected') {
      const approver = parsedTemplate.template_approvers.approvers.find(a => a.email === currentUser.email);
      return approver ? { role: 'approver', user: approver } : null;
    }
    
    return null;
  };

  const renderApproversTable = () => {
    if (!parsedTemplate?.approvers || parsedTemplate.approvers.length === 0) {
      return <Text type="secondary">No approvers configured</Text>;
    }

    const columns = [
      {
        title: 'Stage',
        dataIndex: 'stage',
        key: 'stage',
        render: (stage) => <Tag>{stage || 'Approval'}</Tag>
      },
      {
        title: 'Department',
        dataIndex: 'department',
        key: 'department',
        render: (deptId) => {
          const dept = departments.find(d => d.id === deptId);
          return dept ? dept.name : `${deptId}`;
        }
      },
      {
        title: 'Mandatory',
        dataIndex: 'mandatory',
        key: 'mandatory',
        render: (mandatory) => (
          <Tag color={mandatory ? 'green' : 'orange'}>
            {mandatory ? 'Yes' : 'No'}
          </Tag>
        )
      }
    ];

    return (
      <Table
        columns={columns}
        dataSource={parsedTemplate.approvers}
        pagination={false}
        size="small"
        rowKey={(record, index) => `approver-${index}`}
      />
    );
  };

  // Enhanced text selection handler for TemplatePreview comment/suggestion system
  const handleTextSelection = useCallback(() => {
    if (isAddingComment || isAddingSuggestion || showChoiceModal || 
        !(parsedTemplate?.status === 'pending_review' || parsedTemplate?.status === 'reviewed')) {
      return;
    }
    
    const selection = window.getSelection();
    if (!selection.rangeCount || !pagesContainerRef.current) return;
    
    const range = selection.getRangeAt(0);
    const selectedContent = range.toString().trim();
    
    // Only proceed if we have selected text within the editor area
    if (selectedContent && pagesContainerRef.current.contains(range.commonAncestorContainer)) {
      // Find which page contains the selection
      let pageEl = range.commonAncestorContainer;
      if (pageEl.nodeType === Node.TEXT_NODE) pageEl = pageEl.parentElement;
      pageEl = pageEl.closest('.page-content');
      
      if (!pageEl) return;

      // Create a more accurate text identifier using DOM path
      const startContainer = range.startContainer;
      const endContainer = range.endContainer;
      
      // Get the path to the selected elements
      const getElementPath = (element) => {
        const path = [];
        let current = element.nodeType === Node.TEXT_NODE ? element.parentNode : element;
        
        while (current && current !== pageEl) {
          if (!current.parentNode) break;
          const siblings = Array.from(current.parentNode.children || []);
          const index = siblings.indexOf(current);
          path.unshift({ tagName: current.tagName, index });
          current = current.parentNode;
        }
        return path;
      };
      
      const startPath = getElementPath(startContainer);
      const endPath = getElementPath(endContainer);
      
      // Create unique identifier with DOM positioning
      const textId = createTextIdentifier(selectedContent, JSON.stringify({
        startPath,
        endPath,
        startOffset: range.startOffset,
        endOffset: range.endOffset
      }));
      
      // Get position for comment popup
      const rect = range.getBoundingClientRect();
      const pageRect = pageEl.getBoundingClientRect();
      
      if (!rect || rect.top === 0) return;
      
      const position = {
        top: rect.top - pageRect.top + pageEl.scrollTop,
        left: rect.left - pageRect.left,
        selectedText: selectedContent
      };
      
      setSelectedText(selectedContent);
      setSelectedFragment(textId.id);
      setCommentPosition(position);
      setShowChoiceModal(true);
      
      // Add highlighting to selected text
      highlightSelectedText(range);
      
      // Clear selection after capturing
      selection.removeAllRanges();
    }
  }, [isAddingComment, isAddingSuggestion, showChoiceModal, createTextIdentifier, parsedTemplate?.status]);

  // Add function to highlight selected text (preserved from original)
  const highlightSelectedText = (range) => {
    try {
      // Create a span element to wrap the selected text
      const span = document.createElement('span');
      span.className = 'temp-text-highlight';
      span.style.backgroundColor = 'rgba(255, 235, 59, 0.3)';
      span.style.padding = '2px 0';
      span.style.borderRadius = '2px';
      
      // Surround the range contents with the span
      try {
        range.surroundContents(span);
        
        // Remove highlight after 3 seconds
        setTimeout(() => {
          if (span.parentNode) {
            const parent = span.parentNode;
            while (span.firstChild) {
              parent.insertBefore(span.firstChild, span);
            }
            parent.removeChild(span);
          }
        }, 3000);
      } catch (e) {
        // If surroundContents fails, try extracting and wrapping
        const contents = range.extractContents();
        span.appendChild(contents);
        range.insertNode(span);
        
        setTimeout(() => {
          if (span.parentNode) {
            const parent = span.parentNode;
            while (span.firstChild) {
              parent.insertBefore(span.firstChild, span);
            }
            parent.removeChild(span);
          }
        }, 3000);
      }
    } catch (error) {
      console.error('Error highlighting text:', error);
    }
  };

  // Handle choice selection for comments or suggestions (preserved from original)
  const handleChoiceSelection = (choice) => {
    setShowChoiceModal(false);
    if (choice === 'comment') {
      setIsAddingComment(true);
    } else if (choice === 'suggestion') {
      setIsAddingSuggestion(true);
    }
  };

  // Reset comment/suggestion state (preserved from original)
  const resetCommentSuggestionState = () => {
    setShowChoiceModal(false);
    setIsAddingComment(false);
    setIsAddingSuggestion(false);
    setSelectedText("");
    setCommentText("");
    setSuggestionText("");
    setCommentPosition(null);
    setSelectedFragment("");
  };

  // Enhanced highlighting function for both comments and suggestions (preserved from original)
  const highlightTextInContent = (text, type = 'comment') => {
    if (!text) return;
    // Clear previous
    document.querySelectorAll('.temp-comment-highlight, .temp-suggestion-highlight').forEach(el => {
      el.classList.remove('temp-comment-highlight', 'temp-suggestion-highlight');
      el.style.backgroundColor = '';
    });

    const tryFindInRoot = (rootEl) => {
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const nodeText = node.textContent || '';
        let index = nodeText.indexOf(text);
        if (index === -1) index = nodeText.toLowerCase().indexOf(text.toLowerCase());
        if (index !== -1) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          try {
            const span = document.createElement('span');
            span.className = type === 'suggestion' ? 'temp-suggestion-highlight' : 'temp-comment-highlight';
            span.style.backgroundColor = type === 'suggestion' ? '#fffbf0' : '#fff566';
            span.style.borderLeft = type === 'suggestion' ? '3px solid #faad14' : '3px solid #1890ff';
            span.style.padding = '2px 4px';
            span.style.borderRadius = '3px';
            range.surroundContents(span);
            span.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => {
              if (span.parentNode) {
                const parent = span.parentNode;
                while (span.firstChild) parent.insertBefore(span.firstChild, span);
                parent.removeChild(span);
              }
            }, 5000);
            return true;
          } catch (e) {
            console.error('Error surrounding highlight range', e);
            return false;
          }
        }
      }
      return false;
    };

    let found = false;
    const pages = pagesContainerRef.current?.querySelectorAll('.page-content') || [];
    for (let i = 0; i < pages.length && !found; i++) {
      const root = pages[i];
      if (root) found = tryFindInRoot(root);
    }

    if (found) {
      if (type === 'suggestion') {
        setActiveSuggestionId('temp-highlight');
        setTimeout(() => setActiveSuggestionId(null), 5000);
      } else {
        setActiveCommentId('temp-highlight');
        setTimeout(() => setActiveCommentId(null), 5000);
      }
    } else {
      console.warn('Text not found for highlighting:', text);
    }
  };

  // Comment/Suggestion CRUD operations (preserved from original TemplatePreview)
  
  const saveComment = async () => {
    if (!commentText.trim()) {
      resetCommentSuggestionState();
      return;
    }
    
    setIsSavingComment(true);
    
    try {
      // Generate a unique ID for the comment
      const commentId = `comment-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      
      // Create the new comment object
      const newComment = {
        id: commentId,
        text: commentText,
        highlightedText: selectedText,
        fragmentId: selectedFragment,
        timestamp: new Date(),
        user: currentUser?.name || `${currentUser?.firstName} ${currentUser?.lastName}` || "Current User",
        email: currentUser?.email || "",
        avatar: currentUser?.avatar || null,
        status: "open",
        replies: []
      };
      
      // Update states
      const updatedComments = [...comments, newComment];
      setComments(updatedComments);
      
      // Create the data to save
      const contentData = {
        content: contentHtml,
        comments: updatedComments,
        suggestions: suggestions
      };
      
      // Save to database
      await axios.put(`/api/update_content/${parsedTemplate.id || parsedTemplate.template_id}`, {
        comments: JSON.stringify(contentData)
      }, { headers: getAuthHeaders() || {} });
      
      // Reset state
      resetCommentSuggestionState();
      
    } catch (error) {
      console.error("Error saving comment:", error);
      Modal.error({
        title: 'Error',
        content: 'Error saving comment. Please try again.',
      });
    } finally {
      setIsSavingComment(false);
    }
  };

  const saveSuggestion = async () => {
    if (!suggestionText.trim()) {
      resetCommentSuggestionState();
      return;
    }
    
    setIsSavingSuggestion(true);
    
    try {
      // Generate a unique ID for the suggestion
      const suggestionId = `suggestion-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      
      // Create the new suggestion object
      const newSuggestion = {
        id: suggestionId,
        text: suggestionText,
        highlightedText: selectedText,
        fragmentId: selectedFragment,
        timestamp: new Date(),
        user: currentUser?.name || `${currentUser?.firstName} ${currentUser?.lastName}` || "Current User",
        email: currentUser?.email || "",
        avatar: currentUser?.avatar || null,
        status: "open",
        replies: []
      };
      
      // Update states
      const updatedSuggestions = [...suggestions, newSuggestion];
      setSuggestions(updatedSuggestions);
      
      // Create the data to save
      const contentData = {
        content: contentHtml,
        comments: comments,
        suggestions: updatedSuggestions
      };
      
      // Save to database
      await axios.put(`/api/update_content/${parsedTemplate.id || parsedTemplate.template_id}`, {
        comments: JSON.stringify(contentData)
      }, { headers: getAuthHeaders() || {} });
      
      // Reset state
      resetCommentSuggestionState();
      
    } catch (error) {
      console.error("Error saving suggestion:", error);
      Modal.error({
        title: 'Error',
        content: 'Error saving suggestion. Please try again.',
      });
    } finally {
      setIsSavingSuggestion(false);
    }
  };

  // Comment/Suggestion reply functions (preserved from original)
  const saveReply = async (commentId) => {
    if (!replyText.trim()) {
      setReplyingTo(null);
      setReplyText("");
      return;
    }
    
    setIsSavingReply(true);
    
    try {
      // Generate a unique ID for the reply
      const replyId = `reply-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      
      // Create the new reply object
      const newReply = {
        id: replyId,
        text: replyText,
        timestamp: new Date(),
        user: currentUser?.name || `${currentUser?.firstName} ${currentUser?.lastName}` || "Current User",
        email: currentUser?.email || "",
        avatar: currentUser?.avatar || null
      };
      
      // Update comments with the new reply
      const updatedComments = comments.map(comment => {
        if (comment.id === commentId) {
          return {
            ...comment,
            replies: [...(comment.replies || []), newReply]
          };
        }
        return comment;
      });
      
      setComments(updatedComments);
      
      // Create the data to save
      const contentData = {
        content: contentHtml,
        comments: updatedComments,
        suggestions: suggestions
      };
      
      // Save to database
      await axios.put(`/api/update_content/${parsedTemplate.id || parsedTemplate.template_id}`, {
        comments: JSON.stringify(contentData)
      }, { headers: getAuthHeaders() || {} });
      
      // Reset reply state
      setReplyingTo(null);
      setReplyText("");
      
    } catch (error) {
      console.error("Error saving reply:", error);
      Modal.error({
        title: 'Error',
        content: 'Error saving reply. Please try again.',
      });
    } finally {
      setIsSavingReply(false);
    }
  };

  const saveSuggestionReply = async (suggestionId) => {
    if (!suggestionReplyText.trim()) {
      setReplyToSuggestion(null);
      setSuggestionReplyText("");
      return;
    }
    
    setIsSavingSuggestionReply(true);
    
    try {
      // Generate a unique ID for the reply
      const replyId = `reply-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      
      // Create the new reply object
      const newReply = {
        id: replyId,
        text: suggestionReplyText,
        timestamp: new Date(),
        user: currentUser?.name || `${currentUser?.firstName} ${currentUser?.lastName}` || "Current User",
        email: currentUser?.email || "",
        avatar: currentUser?.avatar || null
      };
      
      // Update suggestions with the new reply
      const updatedSuggestions = suggestions.map(suggestion => {
        if (suggestion.id === suggestionId) {
          return {
            ...suggestion,
            replies: [...(suggestion.replies || []), newReply]
          };
        }
        return suggestion;
      });
      
      setSuggestions(updatedSuggestions);
      
      // Create the data to save
      const contentData = {
        content: contentHtml,
        comments: comments,
        suggestions: updatedSuggestions
      };
      
      // Save to database
      await axios.put(`/api/update_content/${parsedTemplate.id || parsedTemplate.template_id}`, {
        comments: JSON.stringify(contentData)
      }, { headers: getAuthHeaders() || {} });
      
      // Reset reply state
      setReplyToSuggestion(null);
      setSuggestionReplyText("");
      
    } catch (error) {
      console.error("Error saving suggestion reply:", error);
      Modal.error({
        title: 'Error',
        content: 'Error saving suggestion reply. Please try again.',
      });
    } finally {
      setIsSavingSuggestionReply(false);
    }
  };

  // Delete functions (preserved from original)
  const deleteComment = async (commentId, replyId = null) => {
    try {
      let updatedComments;
      
      if (replyId) {
        // Deleting a reply
        const comment = comments.find(c => c.id === commentId);
        const reply = comment?.replies?.find(r => r.id === replyId);
        
        if (reply?.email !== currentUser?.email) {
          Modal.error({
            title: 'Permission Denied',
            content: 'You can only delete your own replies.',
          });
          return;
        }
        
        updatedComments = comments.map(comment => {
          if (comment.id === commentId) {
            return {
              ...comment,
              replies: comment.replies.filter(reply => reply.id !== replyId)
            };
          }
          return comment;
        });
      } else {
        // Deleting a comment
        const commentToDelete = comments.find(comment => comment.id === commentId);
        
        if (!commentToDelete) {
          console.error(`Cannot delete comment: Comment ID ${commentId} not found`);
          return;
        }
        
        if (commentToDelete.email !== currentUser?.email) {
          Modal.error({
            title: 'Permission Denied',
            content: 'You can only delete your own comments.',
          });
          return;
        }
        
        updatedComments = comments.filter(comment => comment.id !== commentId);
      }
      
      setComments(updatedComments);
      
      // Create the data to save
      const contentData = {
        content: contentHtml,
        comments: updatedComments,
        suggestions: suggestions
      };
      
      // Save to database
      await axios.put(`/api/update_content/${parsedTemplate.id || parsedTemplate.template_id}`, {
        comments: JSON.stringify(contentData)
      }, { headers: getAuthHeaders() || {} });
      
      // Clear active comment if it was the deleted one
      if (activeCommentId === commentId && !replyId) {
        setActiveCommentId(null);
      }
      
    } catch (error) {
      console.error("Error deleting comment:", error);
      Modal.error({
        title: 'Error',
        content: 'Error deleting comment. Please try again.',
      });
    }
  };

  const deleteSuggestion = async (suggestionId, replyId = null) => {
    try {
      let updatedSuggestions;
      
      if (replyId) {
        // Deleting a reply
        const suggestion = suggestions.find(s => s.id === suggestionId);
        const reply = suggestion?.replies?.find(r => r.id === replyId);
        
        if (reply?.email !== currentUser?.email) {
          Modal.error({
            title: 'Permission Denied',
            content: 'You can only delete your own replies.',
          });
          return;
        }
        
        updatedSuggestions = suggestions.map(suggestion => {
          if (suggestion.id === suggestionId) {
            return {
              ...suggestion,
              replies: suggestion.replies.filter(reply => reply.id !== replyId)
            };
          }
          return suggestion;
        });
      } else {
        // Deleting a suggestion
        const suggestionToDelete = suggestions.find(suggestion => suggestion.id === suggestionId);
        
        if (!suggestionToDelete) {
          console.error(`Cannot delete suggestion: Suggestion ID ${suggestionId} not found`);
          return;
        }
        
        if (suggestionToDelete.email !== currentUser?.email) {
          Modal.error({
            title: 'Permission Denied',
            content: 'You can only delete your own suggestions.',
          });
          return;
        }
        
        updatedSuggestions = suggestions.filter(suggestion => suggestion.id !== suggestionId);
      }
      
      setSuggestions(updatedSuggestions);
      
      // Create the data to save
      const contentData = {
        content: contentHtml,
        comments: comments,
        suggestions: updatedSuggestions
      };
      
      // Save to database
      await axios.put(`/api/update_content/${parsedTemplate.id || parsedTemplate.template_id}`, {
        comments: JSON.stringify(contentData)
      }, { headers: getAuthHeaders() || {} });
      
      // Clear active suggestion if it was the deleted one
      if (activeSuggestionId === suggestionId && !replyId) {
        setActiveSuggestionId(null);
      }
      
    } catch (error) {
      console.error("Error deleting suggestion:", error);
      Modal.error({
        title: 'Error',
        content: 'Error deleting suggestion. Please try again.',
      });
    }
  };

  // Comment edit system (modified for TemplatePreview with restricted editing)
  const handleMakeEditable = useCallback(() => {
    // In TemplatePreview, we don't allow making text editable/locked
    // This is preserved for compatibility but restricted
    if (parsedTemplate?.status !== 'pending_review' && parsedTemplate?.status !== 'reviewed') {
      return;
    }
    console.log('Make editable disabled in TemplatePreview');
  }, [parsedTemplate?.status]);

  const commentEditSystem = CommentEditSystem({
    user: currentUser,
    pagesContainerRef,
    onContentChange: (changeData) => {
      // Handle comments and suggestions changes
      if (!changeData) return;
      
      console.log('📝 TemplatePreview - handleCommentsChange called with:', changeData);
      
      let updatedComments = comments;
      let updatedSuggestions = suggestions;
      
      switch (changeData.action) {
        case 'add_element':
          if (changeData.elementType === 'comment') {
            const exists = comments.some(c => c.id === changeData.element.id);
            if (!exists) {
              updatedComments = [...comments, changeData.element];
              setComments(updatedComments);
            }
          } else if (changeData.elementType === 'suggestededit') {
            const exists = suggestions.some(s => s.id === changeData.element.id);
            if (!exists) {
              updatedSuggestions = [...suggestions, changeData.element];
              setSuggestions(updatedSuggestions);
            }
          }
          break;
          
        case 'remove_element':
          if (changeData.elementType === 'comment') {
            updatedComments = comments.filter(c => c.id !== changeData.elementId);
            setComments(updatedComments);
          } else if (changeData.elementType === 'suggestededit') {
            updatedSuggestions = suggestions.filter(s => s.id !== changeData.elementId);
            setSuggestions(updatedSuggestions);
          }
          break;
          
        default:
          console.log('Unknown action:', changeData.action);
      }
    },
    showFloatingElements: false, // Disable floating elements in TemplatePreview
    handleMakeEditable,
  });

  const { FloatingToolbar, RightRail } = commentEditSystem;

  // Remove early return spinner - let editor DOM mount immediately with fallback parsedTemplate

  const templateApprovers = typeof parsedTemplate.template_approvers === 'string' 
    ? JSON.parse(parsedTemplate.template_approvers) 
    : parsedTemplate.template_approvers;

  return (
    <>
      <div className="template-page">
        {/* Header */}
        <div className="template-page-header">
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <Button 
              icon={<ArrowLeftOutlined />} 
              onClick={onCancel}
              style={{ marginRight: 16 }}
            />
            <Avatar 
              icon={getTemplateIcon(parsedTemplate)} 
              size={40}
              style={{ 
                backgroundColor: '#f0f2f5', 
                color: '#1890ff', 
                marginRight: 16
              }} 
            />
            <Typography.Title level={4} style={{ margin: 0 }}>
              {parsedTemplate.name || parsedTemplate.title}
            </Typography.Title>
          </div>

          {/* Save & status area */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
              {(parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed') && (
                <>
                  <Tooltip title="Manual save (Ctrl+S)">
                    <Button 
                      icon={<CheckOutlined />}
                      onClick={() => manualSaveContent()}
                      size="small"
                      type="default"
                      loading={isSaving}
                    >
                      Save
                    </Button>
                  </Tooltip>
                  <div style={{ fontSize: '12px', color: '#666', padding: '2px 6px', backgroundColor: '#f0f2f5', borderRadius: '3px', border: '1px solid #d9d9d9' }}>
                    🔄 Auto-save: 1.5s
                  </div>
                </>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Typography.Text strong style={{ marginRight: 8 }}>
                {parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed' ? 'Reviewers:' : 'Approvers:'}
              </Typography.Text>
              {getCurrentUsersToShow().map((user, index) => {
                const isCurrentUser = user.email === currentUser?.email;
                const getStatusColor = (status) => {
                  switch (status?.toLowerCase()) {
                    case 'reviewed':
                    case 'approved':
                      return 'success';
                    case 'rejected':
                      return 'error';
                    case 'pending':
                    default:
                      return 'processing';
                  }
                };
                
                return (
                  <div key={`user-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Badge 
                      status={getStatusColor(user.status)}
                      text={
                        <span style={{ 
                          fontWeight: isCurrentUser ? 'bold' : 'normal',
                          color: isCurrentUser ? '#1890ff' : undefined
                        }}>
                          {user.name}
                          {user.status?.toLowerCase() === 'rejected' && user.comment && ' *'}
                        </span>
                      }
                    />
                    
                    {/* Show action buttons or status for current user */}
                    {isCurrentUser && (() => {
                      const userStatus = user.status?.toLowerCase();
                      const currentUserRole = getCurrentUserRole();
                      
                      if (!currentUserRole) return null;
                      
                      const { role } = currentUserRole;
                      
                      // Show buttons for pending status
                      if (userStatus === 'pending') {
                        if (role === 'reviewer') {
                          return (
                            <Button
                              type="primary"
                              icon={<CheckOutlined />}
                              loading={isReviewing}
                              onClick={handleReview}
                              size="small"
                              style={{ 
                                backgroundColor: '#52c41a',
                                borderColor: '#52c41a'
                              }}
                            >
                              Mark as Reviewed
                            </Button>
                          );
                        } else if (role === 'approver') {
                          return (
                            <Space>
                              <Button
                                type="primary"
                                icon={<CheckOutlined />}
                                loading={isApproving}
                                onClick={handleApprove}
                                size="small"
                                style={{ 
                                  backgroundColor: '#52c41a',
                                  borderColor: '#52c41a'
                                }}
                              >
                                Approve
                              </Button>
                              <Button
                                danger
                                icon={<CloseCircleOutlined />}
                                loading={isRejecting}
                                onClick={() => setShowRejectionModal(true)}
                                size="small"
                              >
                                Reject
                              </Button>
                            </Space>
                          );
                        }
                      }
                      
                      // Show status tags for completed actions
                      return (
                        <Tag 
                          color={userStatus === 'approved' ? 'success' : 
                                 userStatus === 'reviewed' ? 'success' : 
                                 userStatus === 'rejected' ? 'error' : 'default'}
                          icon={userStatus === 'approved' || userStatus === 'reviewed' ? <CheckOutlined /> : 
                                userStatus === 'rejected' ? <CloseCircleOutlined /> : null}
                        >
                          {userStatus === 'approved' ? 'Approved' :
                           userStatus === 'reviewed' ? 'Reviewed' :
                           userStatus === 'rejected' ? 'Rejected' : 'Pending'}
                        </Tag>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        
        {/* Content */}
        <div className="template-page-content">
          {loading ? (
            <div style={{ textAlign: 'center', padding: '40px 0' }}>
              <Spin size="large" />
              <div style={{ marginTop: 16 }}>Loading template...</div>
            </div>
          ) : (
            <div className="template-content">
              <Tabs defaultActiveKey="content" type="card">
                <TabPane tab="Overview" key="overview">
                  <Card style={{ overflow: 'auto' }} bordered={false}>
                    <Descriptions bordered column={1} size="small">
                      <Descriptions.Item label="Template Name">{parsedTemplate.name || parsedTemplate.title}</Descriptions.Item>
                      <Descriptions.Item label="Description">{parsedTemplate.description}</Descriptions.Item>
                      <Descriptions.Item label="Category">{getCategoryDetails(parsedTemplate.category_id || parsedTemplate.categoryId)?.category_name || 'No Category'}</Descriptions.Item>
                      <Descriptions.Item label="Status">
                        <Tag color={
                          parsedTemplate.status === 'approved' ? 'green' :
                          parsedTemplate.status === 'reviewed' ? 'blue' : 
                          parsedTemplate.status === 'rejected' ? 'red' :
                          parsedTemplate.status === 'pending_approval' ? 'orange' :
                          parsedTemplate.status === 'pending_review' ? 'purple' : 'default'
                        }>
                          {parsedTemplate.status === 'approved' ? 'Approved' :
                           parsedTemplate.status === 'reviewed' ? 'Reviewed' : 
                           parsedTemplate.status === 'rejected' ? 'Rejected' :
                           parsedTemplate.status === 'pending_approval' ? 'Pending Approval' :
                           parsedTemplate.status === 'pending_review' ? 'Pending Review' : 'Draft'}
                        </Tag>
                      </Descriptions.Item>
                      <Descriptions.Item label="Created">{parsedTemplate.created_at ? new Date(parsedTemplate.created_at).toLocaleDateString() : new Date().toLocaleDateString()}</Descriptions.Item>
                      <Descriptions.Item label="Last Updated">{parsedTemplate.updated_at ? new Date(parsedTemplate.updated_at).toLocaleDateString() : new Date().toLocaleDateString()}</Descriptions.Item>
                      <Descriptions.Item label="Version">{parsedTemplate.version || '1.0'}</Descriptions.Item>
                      <Descriptions.Item label="Author/Creator">{parsedTemplate.created_by || parsedTemplate.author || 'Unknown'}</Descriptions.Item>
                      <Descriptions.Item label="Document Type">{parsedTemplate.document_type || 'Template'}</Descriptions.Item>
                    </Descriptions>
                  </Card>
                </TabPane>

                <TabPane tab="Content" key="content">
                  <Card style={{ overflow: 'auto' }} bordered={false}>
                    {(parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed') && (
                      <Alert
                        message="Template Content"
                        description={
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>
                              View and comment on the template content. Select text to add comments.
                            </span>
                            <div>
                              <Tag icon={<HighlightOutlined />} color="processing">
                                Select text to add comments
                              </Tag>
                              {comments.length > 0 && (
                                <Tag color="success">
                                  {comments.reduce((total, comment) => total + 1 + (comment.replies?.length || 0), 0)} total interactions
                                </Tag>
                              )}
                            </div>
                          </div>
                        }
                        type="info"
                        showIcon
                        style={{ marginBottom: 16 }}
                      />
                    )}
                    <div className="template-content-preview">
                      {/* TemplateEditor-style Document Renderer */}
                      <div className={`template-container ${isFullScreen ? "full-screen-mode" : ""}`} style={{ display: "flex", flexDirection: "column" }}>
                        <Toolbar
                          paperSize={paperSize}
                          setPaperSize={setPaperSize}
                          user={currentUser}
                          isFullScreen={isFullScreen}
                          toggleFullScreen={() => setIsFullScreen((v) => !v)}
                          orientation={orientation}
                          setOrientation={setOrientation}
                          disabled={parsedTemplate?.status !== 'pending_review' && parsedTemplate?.status !== 'reviewed'}
                        />
                        <div className="main-container">
                          <TOCComponent isFullScreen={isFullScreen} />
                          <div className="content-container">
                            <div className="editor-container">
                              <div
                                ref={pagesContainerRef}
                                className="document-renderer"
                                onBeforeInput={handleBeforeInput}
                                onInput={syncAndNotify}
                                onKeyDown={handleKeyDown}
                                onPaste={handlePaste}
                                onMouseUp={handleTextSelection}
                              />
                              <HeaderFooterManager
                                containerRef={pagesContainerRef}
                                docId={"template-preview"}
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

                            {/* Only show floating elements for pending review */}
                            {(parsedTemplate?.status === 'pending_review' || parsedTemplate?.status === 'reviewed') && (
                              <>
                                <FloatingToolbar />
                                <RightRail />
                              </>
                            )}
                            
                            {/* Comments Panel */}
                            {showComments && (parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed') && (
                              <div className="comments-panel">
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '16px' }}>
                                  <Typography.Title level={5} style={{ margin: 0 }}>
                                    <Space>
                                      <Badge count={comments.reduce((total, comment) => total + 1 + (comment.replies?.length || 0), 0)} showZero>
                                        <CommentOutlined style={{ marginRight: 8 }} />
                                        Comments
                                      </Badge>
                                      <Badge count={suggestions.reduce((total, suggestion) => total + 1 + (suggestion.replies?.length || 0), 0)} showZero>
                                        <BulbOutlined style={{ marginRight: 8 }} />
                                        Suggestions
                                      </Badge>
                                    </Space>
                                  </Typography.Title>
                                  
                                  <Tooltip title="Close comments panel">
                                    <Button 
                                      type="text" 
                                      icon={<CloseOutlined />} 
                                      onClick={() => setShowComments(false)} 
                                      size="small"
                                    />
                                  </Tooltip>
                                </div>
                                
                                {/* Comments List */}
                                {comments.length === 0 ? (
                                  <Empty 
                                    description="No comments yet" 
                                    image={Empty.PRESENTED_IMAGE_SIMPLE} 
                                  />
                                ) : (
                                  <div className="comments-list">
                                    {comments.map(comment => {
                                      const canDeleteComment = comment.email === currentUser?.email;
                                      const totalReplies = comment.replies?.length || 0;
                                      
                                      return (
                                        <Card 
                                          key={comment.id}
                                          data-comment-id={comment.id}
                                          size="small" 
                                          style={{ 
                                            marginBottom: '16px',
                                            borderLeft: '3px solid #1890ff',
                                            backgroundColor: activeCommentId === comment.id ? '#e6f7ff' : 'white'
                                          }}
                                          className={`comment-card ${activeCommentId === comment.id ? 'highlighted-active' : ''}`}
                                        >
                                          {/* Original Comment */}
                                          <div className="comment-header">
                                            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
                                              <Avatar 
                                                size="small" 
                                                src={comment.avatar} 
                                                icon={<UserOutlined />}
                                                style={{ marginRight: 8 }}
                                              />
                                              <div style={{ flex: 1 }}>
                                                <Typography.Text strong>{comment.user}</Typography.Text>
                                                <Typography.Text type="secondary" style={{ fontSize: '12px', marginLeft: 8 }}>
                                                  {new Date(comment.timestamp).toLocaleString()}
                                                </Typography.Text>
                                              </div>
                                              {canDeleteComment && (
                                                <Tooltip title="Delete comment">
                                                  <Button 
                                                    type="text" 
                                                    size="small"
                                                    icon={<DeleteOutlined />} 
                                                    onClick={() => deleteComment(comment.id)}
                                                    danger
                                                  />
                                                </Tooltip>
                                              )}
                                            </div>
                                            
                                            <Typography.Paragraph 
                                              style={{ 
                                                margin: '8px 0', 
                                                fontSize: '14px',
                                                whiteSpace: 'pre-wrap'
                                              }}
                                            >
                                              {comment.text}
                                            </Typography.Paragraph>
                                            
                                            {comment.highlightedText && (
                                              <blockquote 
                                                style={{ 
                                                  margin: '8px 0', 
                                                  paddingLeft: '8px', 
                                                  borderLeft: '2px solid #d9d9d9',
                                                  color: '#666',
                                                  fontSize: '12px',
                                                  cursor: 'pointer'
                                                }}
                                                onClick={() => highlightTextInContent(comment.highlightedText, 'comment')}
                                              >
                                                <HighlightOutlined style={{ marginRight: 4 }} />
                                                "{comment.highlightedText}"
                                              </blockquote>
                                            )}
                                          </div>

                                          {/* Replies Section */}
                                          {comment.replies && comment.replies.length > 0 && (
                                            <div className="replies-section" style={{ marginTop: 12, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
                                              {comment.replies.map(reply => {
                                                const canDeleteReply = reply.email === currentUser?.email;
                                                
                                                return (
                                                  <div key={reply.id} className="reply-item" style={{ marginBottom: 12, paddingLeft: 16, borderLeft: '2px solid #f0f0f0' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
                                                      <Avatar 
                                                        size="small" 
                                                        src={reply.avatar} 
                                                        icon={<UserOutlined />}
                                                        style={{ marginRight: 8 }}
                                                      />
                                                      <div style={{ flex: 1 }}>
                                                        <Typography.Text strong style={{ fontSize: '13px' }}>{reply.user}</Typography.Text>
                                                        <Typography.Text type="secondary" style={{ fontSize: '11px', marginLeft: 8 }}>
                                                          {new Date(reply.timestamp).toLocaleString()}
                                                        </Typography.Text>
                                                      </div>
                                                      {canDeleteReply && (
                                                        <Tooltip title="Delete reply">
                                                          <Button 
                                                            type="text" 
                                                            size="small"
                                                            icon={<DeleteOutlined />} 
                                                            onClick={() => deleteComment(comment.id, reply.id)}
                                                            danger
                                                          />
                                                        </Tooltip>
                                                      )}
                                                    </div>
                                                    <Typography.Text style={{ fontSize: '13px', whiteSpace: 'pre-wrap' }}>
                                                      {reply.text}
                                                    </Typography.Text>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          )}

                                          {/* Reply Input */}
                                          {replyingTo === comment.id ? (
                                            <div style={{ marginTop: 12, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
                                              <Input.TextArea
                                                value={replyText}
                                                onChange={e => setReplyText(e.target.value)}
                                                placeholder="Write a reply..."
                                                autoSize={{ minRows: 2, maxRows: 4 }}
                                                style={{ marginBottom: 8 }}
                                              />
                                              <Space>
                                                <Button 
                                                  type="primary" 
                                                  size="small"
                                                  icon={<SendOutlined />}
                                                  onClick={() => saveReply(comment.id)}
                                                  loading={isSavingReply}
                                                >
                                                  Reply
                                                </Button>
                                                <Button 
                                                  size="small"
                                                  onClick={() => {
                                                    setReplyingTo(null);
                                                    setReplyText("");
                                                  }}
                                                >
                                                  Cancel
                                                </Button>
                                              </Space>
                                            </div>
                                          ) : (
                                            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #f0f0f0' }}>
                                              <Button 
                                                type="text" 
                                                size="small"
                                                onClick={() => setReplyingTo(comment.id)}
                                                style={{ padding: '2px 8px', height: 24 }}
                                              >
                                                💬 Reply {totalReplies > 0 && `(${totalReplies})`}
                                              </Button>
                                            </div>
                                          )}
                                        </Card>
                                      );
                                    })}
                                  </div>
                                )}
                                
                                {/* Suggestions Section */}
                                <Divider style={{ margin: '24px 0' }} />
                                <Typography.Title level={5} style={{ marginBottom: 16 }}>
                                  <BulbOutlined style={{ marginRight: 8, color: '#faad14' }} />
                                  Suggestions
                                </Typography.Title>
                                
                                {suggestions.length === 0 ? (
                                  <Empty 
                                    description="No suggestions yet" 
                                    image={Empty.PRESENTED_IMAGE_SIMPLE} 
                                    style={{ marginBottom: 24 }}
                                  />
                                ) : (
                                  <div className="suggestions-list" style={{ marginBottom: 24 }}>
                                    {suggestions.map(suggestion => {
                                      const canDeleteSuggestion = suggestion.email === currentUser?.email;
                                      const totalReplies = suggestion.replies?.length || 0;
                                      
                                      return (
                                        <Card 
                                          key={suggestion.id}
                                          data-suggestion-id={suggestion.id}
                                          size="small" 
                                          style={{ 
                                            marginBottom: '16px',
                                            borderLeft: '3px solid #faad14',
                                            backgroundColor: activeSuggestionId === suggestion.id ? '#fffbf0' : 'white'
                                          }}
                                          className={`suggestion-card ${activeSuggestionId === suggestion.id ? 'highlighted-active' : ''}`}
                                        >
                                          {/* Original Suggestion */}
                                          <div className="suggestion-header">
                                            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
                                              <Avatar 
                                                size="small" 
                                                src={suggestion.avatar} 
                                                icon={<UserOutlined />}
                                                style={{ marginRight: 8 }}
                                              />
                                              <div style={{ flex: 1 }}>
                                                <Typography.Text strong>{suggestion.user}</Typography.Text>
                                                <Typography.Text type="secondary" style={{ fontSize: '12px', marginLeft: 8 }}>
                                                  {new Date(suggestion.timestamp).toLocaleString()}
                                                </Typography.Text>
                                              </div>
                                              {canDeleteSuggestion && (
                                                <Tooltip title="Delete suggestion">
                                                  <Button 
                                                    type="text" 
                                                    size="small"
                                                    icon={<DeleteOutlined />} 
                                                    onClick={() => deleteSuggestion(suggestion.id)}
                                                    danger
                                                  />
                                                </Tooltip>
                                              )}
                                            </div>
                                            
                                            <Typography.Paragraph 
                                              style={{ 
                                                margin: '8px 0', 
                                                fontSize: '14px',
                                                whiteSpace: 'pre-wrap',
                                                backgroundColor: '#fafafa',
                                                padding: '8px',
                                                borderRadius: '4px',
                                                border: '1px solid #f0f0f0'
                                              }}
                                            >
                                              <BulbOutlined style={{ marginRight: 4, color: '#faad14' }} />
                                              {suggestion.text}
                                            </Typography.Paragraph>
                                            
                                            {suggestion.highlightedText && (
                                              <blockquote 
                                                style={{ 
                                                  margin: '8px 0', 
                                                  paddingLeft: '8px', 
                                                  borderLeft: '2px solid #faad14',
                                                  color: '#666',
                                                  fontSize: '12px',
                                                  cursor: 'pointer',
                                                  backgroundColor: '#fffbf0'
                                                }}
                                                onClick={() => highlightTextInContent(suggestion.highlightedText, 'suggestion')}
                                              >
                                                <HighlightOutlined style={{ marginRight: 4 }} />
                                                "{suggestion.highlightedText}"
                                              </blockquote>
                                            )}
                                          </div>

                                          {/* Replies Section */}
                                          {suggestion.replies && suggestion.replies.length > 0 && (
                                            <div className="replies-section" style={{ marginTop: 12, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
                                              {suggestion.replies.map(reply => {
                                                const canDeleteReply = reply.email === currentUser?.email;
                                                
                                                return (
                                                  <div key={reply.id} className="reply-item" style={{ marginBottom: 12, paddingLeft: 16, borderLeft: '2px solid #ffeaa7' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
                                                      <Avatar 
                                                        size="small" 
                                                        src={reply.avatar} 
                                                        icon={<UserOutlined />}
                                                        style={{ marginRight: 8 }}
                                                      />
                                                      <div style={{ flex: 1 }}>
                                                        <Typography.Text strong style={{ fontSize: '13px' }}>{reply.user}</Typography.Text>
                                                        <Typography.Text type="secondary" style={{ fontSize: '11px', marginLeft: 8 }}>
                                                          {new Date(reply.timestamp).toLocaleString()}
                                                        </Typography.Text>
                                                      </div>
                                                      {canDeleteReply && (
                                                        <Tooltip title="Delete reply">
                                                          <Button 
                                                            type="text" 
                                                            size="small"
                                                            icon={<DeleteOutlined />} 
                                                            onClick={() => deleteSuggestion(suggestion.id, reply.id)}
                                                            danger
                                                          />
                                                        </Tooltip>
                                                      )}
                                                    </div>
                                                    <Typography.Text style={{ fontSize: '13px', whiteSpace: 'pre-wrap' }}>
                                                      {reply.text}
                                                    </Typography.Text>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          )}

                                          {/* Reply Input */}
                                          {replyToSuggestion === suggestion.id ? (
                                            <div style={{ marginTop: 12, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
                                              <Input.TextArea
                                                value={suggestionReplyText}
                                                onChange={e => setSuggestionReplyText(e.target.value)}
                                                placeholder="Write a reply..."
                                                autoSize={{ minRows: 2, maxRows: 4 }}
                                                style={{ marginBottom: 8 }}
                                              />
                                              <Space>
                                                <Button 
                                                  type="primary" 
                                                  size="small"
                                                  icon={<SendOutlined />}
                                                  onClick={() => saveSuggestionReply(suggestion.id)}
                                                  loading={isSavingSuggestionReply}
                                                >
                                                  Reply
                                                </Button>
                                                <Button 
                                                  size="small"
                                                  onClick={() => {
                                                    setReplyToSuggestion(null);
                                                    setSuggestionReplyText("");
                                                  }}
                                                >
                                                  Cancel
                                                </Button>
                                              </Space>
                                            </div>
                                          ) : (
                                            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #f0f0f0' }}>
                                              <Button 
                                                type="text" 
                                                size="small"
                                                onClick={() => setReplyToSuggestion(suggestion.id)}
                                                style={{ padding: '2px 8px', height: 24 }}
                                              >
                                                💡 Reply {totalReplies > 0 && `(${totalReplies})`}
                                              </Button>
                                            </div>
                                          )}
                                        </Card>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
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
                      
                      {/* Show Comments Button (when panel is hidden) */}
                      {!showComments && (parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed') && (
                        <Button 
                          type="primary"
                          icon={<CommentOutlined />}
                          className="show-comments-btn"
                          onClick={() => setShowComments(true)}
                        >
                          <Badge count={comments.reduce((total, comment) => total + 1 + (comment.replies?.length || 0), 0)} showZero>
                            Show Comments
                          </Badge>
                        </Button>
                      )}
                    </div>
                  </Card>
                </TabPane>

                <TabPane tab="Structure" key="structure">
                  <Card bordered={false}>
                    <div className="template-structure">
                      <Card title="Locked Elements" size="small" style={{ marginBottom: 16 }}>
                        {renderLockedElements()}
                      </Card>
                      
                      <Card title="Document Structure" size="small" style={{ marginBottom: 16 }}>
                        <ul>
                          {parsedTemplate.includeTableOfContents && <li>Includes Table of Contents</li>}
                          {parsedTemplate.allowAttachments && <li>Allows File Attachments</li>}
                          {!parsedTemplate.includeTableOfContents && !parsedTemplate.allowAttachments && 
                            <Text type="secondary">No special structure settings</Text>}
                        </ul>
                      </Card>
                      
                      <Card title="Content Statistics" size="small" style={{ marginBottom: 16 }}>
                        <Descriptions size="small" column={2}>
                          <Descriptions.Item label="Word Count">
                            {typeof contentHtml === 'string' ? contentHtml.replace(/<[^>]*>/g, '').split(/\s+/).filter(word => word.length > 0).length : 0}
                          </Descriptions.Item>
                          <Descriptions.Item label="Character Count">
                            {typeof contentHtml === 'string' ? contentHtml.replace(/<[^>]*>/g, '').length : 0}
                          </Descriptions.Item>
                          <Descriptions.Item label="Comments">
                            {comments.length}
                          </Descriptions.Item>
                          <Descriptions.Item label="Suggestions">
                            {suggestions.length}
                          </Descriptions.Item>
                          <Descriptions.Item label="Comment Replies">
                            {comments.reduce((total, comment) => total + (comment.replies?.length || 0), 0)}
                          </Descriptions.Item>
                          <Descriptions.Item label="Suggestion Replies">
                            {suggestions.reduce((total, suggestion) => total + (suggestion.replies?.length || 0), 0)}
                          </Descriptions.Item>
                        </Descriptions>
                      </Card>
                    </div>
                  </Card>
                </TabPane>

                <TabPane tab="Approvers" key="approvers">
                  <Card bordered={false}>
                    <div style={{ marginBottom: 16 }}>
                      <Typography.Title level={5}>
                        {parsedTemplate.status === 'pending_review' || parsedTemplate.status === 'reviewed' ? 'Reviewers Status' : 'Approvers Status'}
                      </Typography.Title>
                      
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        {getCurrentUsersToShow().map((user, index) => (
                          <Card key={index} size="small" style={{ 
                            borderLeft: `4px solid ${
                              user.status === 'Approved' || user.status === 'Reviewed' ? '#52c41a' :
                              user.status === 'Rejected' ? '#ff4d4f' : '#faad14'
                            }` 
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                              <div style={{ flex: 1 }}>
                                <Descriptions size="small" column={2}>
                                  <Descriptions.Item label="Name">{user.name}</Descriptions.Item>
                                  <Descriptions.Item label="Email">{user.email}</Descriptions.Item>
                                </Descriptions>
                                
                                {user.comment && (
                                  <div style={{ marginTop: 8, padding: 8, backgroundColor: '#fff2e8', borderRadius: 4 }}>
                                    <Typography.Text strong style={{ fontSize: '12px', color: '#d46b08' }}>
                                      Rejection Reason:
                                    </Typography.Text>
                                    <Typography.Paragraph style={{ margin: '4px 0 0 0', fontSize: '13px' }}>
                                      {user.comment}
                                    </Typography.Paragraph>
                                  </div>
                                )}
                              </div>
                            </div>
                          </Card>
                        ))}
                      </div>
                    </div>
                    
                    <Divider />
                    
                    <Typography.Title level={5}>Required Approvers Configuration</Typography.Title>
                    {renderApproversTable()}
                  </Card>
                </TabPane>

                <TabPane tab="Activity" key="activity">
                  <Card bordered={false}>
                    <Typography.Title level={5}>Recent Activity</Typography.Title>
                    
                    {comments.length === 0 && suggestions.length === 0 ? (
                      <Empty 
                        description="No activity yet" 
                        image={Empty.PRESENTED_IMAGE_SIMPLE} 
                      />
                    ) : (
                      <div className="activity-timeline">
                        {[
                          // Comments and their replies
                          ...comments.flatMap(comment => [
                            {
                              type: 'comment',
                              timestamp: comment.timestamp,
                              user: comment.user,
                              text: comment.text,
                              highlightedText: comment.highlightedText
                            },
                            ...(comment.replies || []).map(reply => ({
                              type: 'reply',
                              timestamp: reply.timestamp,
                              user: reply.user,
                              text: reply.text,
                              parentComment: comment.text.substring(0, 50) + '...'
                            }))
                          ]),
                          // Suggestions and their replies
                          ...suggestions.flatMap(suggestion => [
                            {
                              type: 'suggestion',
                              timestamp: suggestion.timestamp,
                              user: suggestion.user,
                              text: suggestion.text,
                              highlightedText: suggestion.highlightedText
                            },
                            ...(suggestion.replies || []).map(reply => ({
                              type: 'suggestion-reply',
                              timestamp: reply.timestamp,
                              user: reply.user,
                              text: reply.text,
                              parentSuggestion: suggestion.text.substring(0, 50) + '...'
                            }))
                          ])
                        ]
                          .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
                          .map((activity, index) => (
                            <Card key={index} size="small" style={{ marginBottom: 8 }}>
                              <div style={{ display: 'flex', alignItems: 'flex-start' }}>
                                <Avatar 
                                  size="small" 
                                  icon={<UserOutlined />}
                                  style={{ marginRight: 8, flexShrink: 0 }}
                                />
                                <div style={{ flex: 1 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
                                    <Typography.Text strong>{activity.user}</Typography.Text>
                                    <Typography.Text type="secondary" style={{ fontSize: '12px', marginLeft: 8 }}>
                                      {activity.type === 'reply' ? 'replied to comment' : 
                                       activity.type === 'suggestion-reply' ? 'replied to suggestion' :
                                       activity.type === 'suggestion' ? 'suggested' : 'commented'}
                                    </Typography.Text>
                                    <Typography.Text type="secondary" style={{ fontSize: '11px', marginLeft: 8 }}>
                                      {new Date(activity.timestamp).toLocaleString()}
                                    </Typography.Text>
                                  </div>
                                  
                                  <Typography.Text style={{ fontSize: '13px' }}>
                                    {activity.text}
                                  </Typography.Text>
                                  
                                  {(activity.type === 'comment' || activity.type === 'suggestion') && activity.highlightedText && (
                                    <blockquote style={{ 
                                      margin: '4px 0 0 0', 
                                      paddingLeft: '8px', 
                                      borderLeft: activity.type === 'suggestion' ? '2px solid #faad14' : '2px solid #d9d9d9',
                                      color: '#666',
                                      fontSize: '11px',
                                      backgroundColor: activity.type === 'suggestion' ? 'rgba(250, 173, 20, 0.1)' : 'transparent'
                                    }}>
                                      {activity.type === 'suggestion' && <BulbOutlined style={{ marginRight: 4, color: '#faad14' }} />}
                                      "{activity.highlightedText}"
                                    </blockquote>
                                  )}
                                  
                                  {activity.type === 'reply' && (
                                    <Typography.Text type="secondary" style={{ fontSize: '11px' }}>
                                      Reply to: {activity.parentComment}
                                    </Typography.Text>
                                  )}
                                  
                                  {activity.type === 'suggestion-reply' && (
                                    <Typography.Text type="secondary" style={{ fontSize: '11px' }}>
                                      Reply to suggestion: {activity.parentSuggestion}
                                    </Typography.Text>
                                  )}
                                </div>
                              </div>
                            </Card>
                          ))}
                      </div>
                    )}
                  </Card>
                </TabPane>

                <TabPane tab="Notes" key="notes">
                  <Card bordered={false}>
                    <Typography.Title level={5}>Template Notes</Typography.Title>
                    {parsedTemplate.notes ? (
                      <div style={{ 
                        whiteSpace: 'pre-wrap', 
                        padding: 16, 
                        backgroundColor: '#fafafa', 
                        border: '1px solid #e8e8e8',
                        borderRadius: 4
                      }}>
                        {parsedTemplate.notes}
                      </div>
                    ) : (
                      <Empty 
                        description="No additional notes provided" 
                        image={Empty.PRESENTED_IMAGE_SIMPLE} 
                      />
                    )}
                    
                    <Divider />
                    
                    <Typography.Title level={5}>Usage Guidelines</Typography.Title>
                    <ul>
                      <li>Select any text in the content area to add comments or suggestions</li>
                      <li>Comments are for sharing thoughts and questions about the content</li>
                      <li>Suggestions are for proposing specific improvements or changes</li>
                      <li>Both comments and suggestions are saved automatically and visible to all reviewers</li>
                      <li>Use replies to respond to specific comments or suggestions</li>
                      <li>Only authors can delete their own comments, suggestions, and replies</li>
                      <li>Template reviewers can mark templates as reviewed</li>
                      <li>Template approvers can approve or reject templates with comments</li>
                    </ul>
                  </Card>
                </TabPane>
              </Tabs>
            </div>
          )}
        </div>

        {/* Modals for Comment/Suggestion system (preserved from original) */}
        <Modal
          title={
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <CommentOutlined style={{ marginRight: 8 }} />
              Add Comment
            </div>
          }
          visible={isAddingComment}
          onOk={saveComment}
          onCancel={() => resetCommentSuggestionState()}
          okText="Save Comment"
          cancelText="Cancel"
          confirmLoading={isSavingComment}
          width={500}
          style={{ top: 50 }}
        >
          <div style={{ marginBottom: 16 }}>
            <Typography.Text strong>Selected text:</Typography.Text>
            <blockquote style={{ 
              margin: '8px 0', 
              padding: '12px', 
              backgroundColor: 'rgba(24, 144, 255, 0.05)',
              borderLeft: '3px solid #1890ff',
              borderRadius: '4px',
              fontSize: '13px',
              fontStyle: 'italic'
            }}>
              "{selectedText}"
            </blockquote>
          </div>
          
          <Form.Item label="Your Comment" style={{ marginBottom: 8 }}>
            <Input.TextArea
              value={commentText}
              onChange={e => setCommentText(e.target.value)}
              placeholder="Enter your comment about the selected text..."
              autoSize={{ minRows: 3, maxRows: 8 }}
              autoFocus
              showCount
              maxLength={1000}
            />
          </Form.Item>
          
          <Typography.Text type="secondary" style={{ fontSize: '12px' }}>
            Your comment will be visible to all reviewers and can be replied to by others.
          </Typography.Text>
        </Modal>

        {/* Choice Modal */}
        <Modal
          title={
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <HighlightOutlined style={{ marginRight: 8 }} />
              What would you like to add?
            </div>
          }
          visible={showChoiceModal}
          footer={null}
          onCancel={() => resetCommentSuggestionState()}
          width={400}
          style={{ top: 50 }}
        >
          <div style={{ marginBottom: 16 }}>
            <Typography.Text strong>Selected text:</Typography.Text>
            <blockquote style={{ 
              margin: '8px 0', 
              padding: '12px', 
              backgroundColor: 'rgba(24, 144, 255, 0.05)',
              borderLeft: '3px solid #1890ff',
              borderRadius: '4px',
              fontSize: '13px',
              fontStyle: 'italic'
            }}>
              "{selectedText}"
            </blockquote>
          </div>
          
          <Typography.Text style={{ display: 'block', marginBottom: 16, fontSize: '14px' }}>
            Choose what you'd like to add about the selected text:
          </Typography.Text>
          
          <Space direction="vertical" style={{ width: '100%' }} size="large">
            <Button 
              type="primary" 
              size="large"
              icon={<CommentOutlined />}
              onClick={() => handleChoiceSelection('comment')}
              style={{ width: '100%', height: '60px', fontSize: '16px' }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <span style={{ fontWeight: 'bold' }}>Add Comment</span>
                <span style={{ fontSize: '12px', opacity: 0.8 }}>Share your thoughts or ask questions</span>
              </div>
            </Button>
            
            <Button 
              type="default" 
              size="large"
              icon={<BulbOutlined />}
              onClick={() => handleChoiceSelection('suggestion')}
              style={{ 
                width: '100%', 
                height: '60px', 
                fontSize: '16px',
                borderColor: '#faad14',
                color: '#faad14'
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <span style={{ fontWeight: 'bold' }}>Add Suggestion</span>
                <span style={{ fontSize: '12px', opacity: 0.8 }}>Propose improvements or changes</span>
              </div>
            </Button>
          </Space>
        </Modal>

        {/* Suggestion Modal */}
        <Modal
          title={
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <BulbOutlined style={{ marginRight: 8, color: '#faad14' }} />
              Add Suggestion
            </div>
          }
          visible={isAddingSuggestion}
          onOk={saveSuggestion}
          onCancel={() => resetCommentSuggestionState()}
          okText="Save Suggestion"
          cancelText="Cancel"
          confirmLoading={isSavingSuggestion}
          width={500}
          style={{ top: 50 }}
        >
          <div style={{ marginBottom: 16 }}>
            <Typography.Text strong>Selected text:</Typography.Text>
            <blockquote style={{ 
              margin: '8px 0', 
              padding: '12px', 
              backgroundColor: 'rgba(250, 173, 20, 0.1)',
              borderLeft: '3px solid #faad14',
              borderRadius: '4px',
              fontSize: '13px',
              fontStyle: 'italic'
            }}>
              "{selectedText}"
            </blockquote>
          </div>
          
          <Form.Item label="Your Suggestion" style={{ marginBottom: 8 }}>
            <Input.TextArea
              value={suggestionText}
              onChange={e => setSuggestionText(e.target.value)}
              placeholder="Enter your suggestion for improving the selected text..."
              autoSize={{ minRows: 3, maxRows: 8 }}
              autoFocus
              showCount
              maxLength={1000}
            />
          </Form.Item>
          
          <Typography.Text type="secondary" style={{ fontSize: '12px' }}>
            Your suggestion will be visible to all reviewers and can help improve the template content.
          </Typography.Text>
        </Modal>

        {/* Rejection Modal (preserved from original) */}
        <Modal
          title={
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <CloseCircleOutlined style={{ marginRight: 8, color: '#ff4d4f' }} />
              Reject Template
            </div>
          }
          visible={showRejectionModal}
          onOk={handleReject}
          onCancel={() => {
            setShowRejectionModal(false);
            setRejectionComment("");
          }}
          okText="Reject Template"
          cancelText="Cancel"
          confirmLoading={isRejecting}
          okButtonProps={{ danger: true }}
          width={500}
        >
          <Alert
            message="Template Rejection"
            description="Please provide a reason for rejecting this template. This will help the template creator understand what needs to be improved."
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
          />
          
          <Form.Item label="Rejection Reason" required>
            <Input.TextArea
              value={rejectionComment}
              onChange={e => setRejectionComment(e.target.value)}
              placeholder="Please explain why you are rejecting this template..."
              autoSize={{ minRows: 4, maxRows: 8 }}
              autoFocus
              showCount
              maxLength={500}
            />
          </Form.Item>
          
          <Typography.Text type="secondary" style={{ fontSize: '12px' }}>
            Your rejection reason will be saved and visible to the template creator and other stakeholders.
          </Typography.Text>
        </Modal>
      </div>

      {/* Enhanced Global Styles (preserved and enhanced) */}
      <style jsx global>{`
        .template-page {
          background-color: #f0f2f5;
          min-height: 100vh;
        }
        
        .template-page-header {
          background-color: #fff;
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
          padding: 16px 24px;
          margin-bottom: 24px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          position: sticky;
          top: 0;
          z-index: 100;
        }
        
        .template-page-content {
          padding: 0 24px 24px 24px;
        }
        
        .template-content {
          background-color: #fff;
          min-height: calc(100vh - 140px);
          border-radius: 8px;
          overflow: hidden;
        }
        
        /* TemplateEditor-style classes */
        .template-container {
          background-color: #f5f5f5;
          min-height: 100vh;
        }
        
        .template-container.full-screen-mode {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          z-index: 9999;
          background-color: white;
        }
        
        .main-container {
          display: flex;
          height: calc(100vh - 60px);
        }
        
        .content-container {
          flex: 1;
          display: flex;
          position: relative;
          flex-direction: row; /* Ensure comments panel sits to the right */
        }
        
        .editor-container {
          flex: 1;
          position: relative;
          overflow: auto;
          display: flex;
          justify-content: flex-start;
          align-items: flex-start;
          padding: 0;
          background-color: transparent;
        }
        
        .document-renderer {
          width: fit-content; /* Match TemplateEditor behavior */
          max-width: none;
          margin: 0 12px; /* Tighter spacing to reduce gaps */
          position: relative;
        }
        /* Extra-tighten spacing between TOC and editor, and editor and rail */
        .template-page .main-container > .content-container .document-renderer {
          margin-left: 8px !important;
          margin-right: 8px !important;
        }
        
        /* Pending Review specific compact sizing for rail and pill */
        .template-page .doc-rail {
          padding: 6px 4px 36px 6px;
          margin-left: 4px;
          margin-right: 4px;
          max-width: 160px;
        }
        .template-page .doc-rail__card {
          padding: 6px;
          margin-bottom: 6px;
          font-size: 12px;
        }
        .template-page .doc-rail__composer .form-control {
          font-size: 11px;
          min-height: 40px;
          max-height: 100px;
          padding: 4px 6px;
        }
        .template-page .doc-rail__chip {
          font-size: 10px;
          padding: 1px 4px;
          max-width: 150px;
        }
        .template-page .selection-pill {
          gap: 4px;
          padding: 4px;
          border-radius: 12px;
          width: 28px;
        }
        .template-page .selection-pill button {
          width: 22px;
          height: 22px;
        }
        .template-page .selection-pill i { font-size: 12px; }
        
        .page {
          background: white;
          margin: 0 auto 30px auto;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.1);
          position: relative;
          overflow: hidden;
        }
        
        .page.a4.portrait {
          width: 210mm;
          min-height: 297mm;
          max-height: 297mm;
        }
        
        .page.a4.landscape {
          width: 297mm;
          min-height: 210mm;
          max-height: 210mm;
        }
        
        .page-logo-strip {
          background-color: #fafafa;
          border-bottom: 1px solid #e8e8e8;
        }
        
        .page-header {
          border-bottom: 1px solid #e8e8e8;
          background-color: #fafafa;
        }
        
        .page-content {
          flex: 1;
          padding: 20px 24px;
          overflow: hidden;
          position: relative;
        }
        
        .page-footer {
          border-top: 1px solid #e8e8e8;
          background-color: #fafafa;
        }
        
        .page-counter-chip {
          position: fixed;
          bottom: 20px;
          right: 20px;
          background: rgba(0, 0, 0, 0.8);
          color: white;
          padding: 8px 16px;
          border-radius: 20px;
          font-size: 12px;
          z-index: 1000;
        }
        
        .toc-toggle-button {
          position: fixed;
          top: 20px;
          left: 20px;
          z-index: 10000;
          background: #1890ff;
          color: white;
          border: none;
          border-radius: 50%;
          width: 40px;
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
        }
        
        /* Comments Panel Styles */
        .comments-panel {
          flex: 0 0 400px;
          border-left: 1px solid #e8e8e8;
          padding: 16px;
          background-color: #f9f9f9;
          overflow-y: auto;
          max-height: 100vh;
        }
        
        .comments-panel::-webkit-scrollbar {
          width: 6px;
        }
        
        .comments-panel::-webkit-scrollbar-track {
          background: #f1f1f1;
          border-radius: 3px;
        }
        
        .comments-panel::-webkit-scrollbar-thumb {
          background: #c1c1c1;
          border-radius: 3px;
        }
        
        .comments-panel::-webkit-scrollbar-thumb:hover {
          background: #a1a1a1;
        }
        
        .show-comments-btn {
          position: fixed;
          right: 24px;
          top: 400px;
          z-index: 1000;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
        }
        
        .comment-card, .suggestion-card {
          transition: all 0.2s ease;
          border-radius: 8px !important;
        }
        
        .comment-card:hover, .suggestion-card:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1) !important;
        }
        
        .highlighted-active {
          border-left-color: #52c41a !important;
          background-color: #f6ffed !important;
        }
        
        .temp-text-highlight {
          background-color: rgba(255, 235, 59, 0.4) !important;
          border-radius: 3px;
          padding: 1px 2px;
          transition: background-color 0.3s ease;
        }
        
        .temp-comment-highlight {
          background-color: #fff566 !important;
          border-left: 3px solid #1890ff !important;
          padding: 2px 4px !important;
          border-radius: 3px !important;
        }
        
        .temp-suggestion-highlight {
          background-color: #fffbf0 !important;
          border-left: 3px solid #faad14 !important;
          padding: 2px 4px !important;
          border-radius: 3px !important;
        }
        
        /* make caret visible and remove focus outline */
        .page-content[contenteditable="true"] {
          caret-color: #000 !important;
          outline: none !important;
        }
        .page-content[contenteditable="true"]:focus {
          box-shadow: none !important;
          outline: none !important;
        }

        /* ensure empty paragraphs show consistent height so caret is visible */
        .page-content p:empty::before {
          content: '';
          display: block;
          min-height: 1.2em;
        }

        /* small accessibility tweak so clicks focus editor area */
        .document-renderer { cursor: text; }
        
        /* Print styles for A4 compatibility */
        @media print {
          .template-page-header,
          .comments-panel,
          .show-comments-btn,
          .page-counter-chip,
          .toc-toggle-button {
            display: none !important;
          }
          
          .page {
            box-shadow: none;
            margin: 0;
            page-break-after: always;
          }
          
          .page:last-child {
            page-break-after: avoid;
          }
          
          .editor-container {
            background-color: white !important;
            padding: 0 !important;
          }
          
          .document-renderer {
            max-width: 100% !important;
          }
        }
        
        /* Responsive adjustments */
        @media (max-width: 1400px) {
          .comments-panel {
            flex: 0 0 350px;
          }
        }
        
        @media (max-width: 1200px) {
          .comments-panel {
            flex: 0 0 300px;
          }
        }
        
        @media (max-width: 768px) {
          .template-page-content {
            padding: 0 12px 12px 12px;
          }
          
          .template-page-header {
            padding: 12px 16px;
            flex-direction: column;
            gap: 12px;
            align-items: stretch;
          }
          
          .comments-panel {
            flex: 0 0 100%;
            border-left: none;
            border-top: 1px solid #e8e8e8;
            max-height: 50vh;
          }
          
          .main-container {
            flex-direction: column;
            height: auto;
          }
          
          .editor-container {
            padding: 12px;
          }
          
          .page {
            width: 100% !important;
            min-height: auto !important;
            max-height: none !important;
            margin-bottom: 20px;
          }
          
          .show-comments-btn {
            position: absolute;
            right: 12px;
            top: 12px;
          }
        }
      `}</style>
    </>
  );
};

TemplatePreview.propTypes = {
  template: PropTypes.object.isRequired,
  categories: PropTypes.array,
  users: PropTypes.array,
  departments: PropTypes.array,
  currentUser: PropTypes.object,
  onCancel: PropTypes.func.isRequired
};

TemplatePreview.defaultProps = {
  categories: [],
  users: [],
  departments: []
};

export default TemplatePreview;