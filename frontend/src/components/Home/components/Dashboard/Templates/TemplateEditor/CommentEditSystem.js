import React, { useState, useRef, useCallback, useEffect } from "react";
import { Form, Button } from "react-bootstrap";
import { socket } from '../../../../../../utils/SocketProvider';

const CommentEditSystem = ({ 
  user, 
  pagesContainerRef, 
  onContentChange,
  showFloatingElements = true,
  handleMakeEditable // Add toggle lock handler
}) => {
  // Comment and Edit functionality state
  const [floatingElements, setFloatingElements] = useState([]);
  const [isCommenting, setIsCommenting] = useState(false);
  const [isSuggestingEdit, setIsSuggestingEdit] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [suggestEditText, setSuggestEditText] = useState("");
  const [commentPosition, setCommentPosition] = useState(null);
  const [suggestEditPosition, setSuggestEditPosition] = useState(null);
  const [activeItemId, setActiveItemId] = useState(null);
  const [activeReplyId, setActiveReplyId] = useState(null);
  const [replyText, setReplyText] = useState("");
  const [showFloatingButton, setShowFloatingButton] = useState(false);
  const [floatingButtonPosition, setFloatingButtonPosition] = useState({ top: 0, left: 0 });

  // New state for Google Docs-like UI
  const [railMetrics, setRailMetrics] = useState({
    left: 0,        // x offset inside pagesContainerRef
    width: 240,     // computed rail width - reduced for better fit
    top: 0,         // for completeness (always 0)
  });

  const [pillPos, setPillPos] = useState({ top: 0, left: 0, show: false });

  // Comment and Edit functionality refs
  const floatingElementsRef = useRef(floatingElements);
  const selectedRangeRef = useRef(null);

  // Update ref when state changes
  useEffect(() => {
    floatingElementsRef.current = floatingElements;
  }, [floatingElements]);
  
  // Manage comments-active and toc-collapsed classes for optimal space usage
  useEffect(() => {
    const updateClasses = () => {
      const contentContainer = document.querySelector('.content-container');
      const documentRenderer = document.querySelector('.document-renderer');
      const isCommentsVisible = floatingElements.length > 0 || isCommenting || isSuggestingEdit;
      const isTOCCollapsed = documentRenderer && documentRenderer.classList.contains('toc-collapsed');
      
      if (contentContainer) {
        if (isCommentsVisible) {
          contentContainer.classList.add('comments-active');
        } else {
          contentContainer.classList.remove('comments-active');
        }
        
        if (isTOCCollapsed) {
          contentContainer.classList.add('toc-collapsed');
        } else {
          contentContainer.classList.remove('toc-collapsed');
        }
      }
    };
    
    updateClasses();
    
    // Also update when TOC classes change (with a small delay for DOM updates)
    const timer = setTimeout(updateClasses, 100);
    return () => clearTimeout(timer);
  }, [floatingElements.length, isCommenting, isSuggestingEdit]);

  // Helper function to create proper user display name from user data
  const getUserDisplayName = useCallback((userData) => {
    if (!userData) return "Anonymous";
    if (userData.firstName && userData.lastName) {
      return `${userData.firstName} ${userData.lastName}`;
    }
    if (userData.firstName) return userData.firstName;
    if (userData.lastName) return userData.lastName;
    if (userData.email) return userData.email;
    return "Anonymous";
  }, []);

  // Helper functions for Google Docs-like UI
  const getPageFromSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    let n = sel.getRangeAt(0).commonAncestorContainer;
    if (n.nodeType === Node.TEXT_NODE) n = n.parentNode;
    return n?.closest?.('.page') || null;
  };

  const recomputeRail = (rangeRectOverride = null) => {
    // Do nothing while typing/clicking inside the rail
    const ae = document.activeElement;
    if (ae && (ae.closest?.('.doc-rail') || ae.closest?.('.selection-pill'))) {
      return;
    }
    const root = pagesContainerRef.current;
    if (!root) return;

    const pageEl = getPageFromSelection() || root.querySelector('.page');
    if (!pageEl) return;

    const rootRect = root.getBoundingClientRect();
    const pageRect = pageEl.getBoundingClientRect();

    // Check if TOC is collapsed by looking for the toc-collapsed class
    const documentRenderer = root.querySelector('.document-renderer');
    const isTOCCollapsed = documentRenderer && documentRenderer.classList.contains('toc-collapsed');
    
    let finalWidth, left;
    
    if (isTOCCollapsed) {
      // When TOC is collapsed, use ultra-compact rail for Pending Review visibility
      const availableRightSpace = rootRect.right - pageRect.right;
      const maxAllowedWidth = Math.min(160, availableRightSpace - 24);
      finalWidth = Math.max(120, Math.min(maxAllowedWidth, 150));
      left = (pageRect.right - rootRect.left) + root.scrollLeft + 8; // Hug the page edge
    } else {
      // Normal positioning when TOC is expanded - keep compact rail
      const rightGutterPx = (rootRect.right - pageRect.right);
      const railPadding = 12;
      const width = Math.max(
        120,
        Math.min(160, Math.floor(rightGutterPx - railPadding))
      );
      finalWidth = isFinite(width) && width >= 120 ? width : 120;
      left = (pageRect.right - rootRect.left) + root.scrollLeft + 8; // Closer to the page
    }

    setRailMetrics({
      left,
      width: finalWidth,
      top: root.scrollTop
    });

    // optional: position the pill hugging the page edge near selection
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setPillPos(p => ({ ...p, show: false }));
      return;
    }
    const r = rangeRectOverride || sel.getRangeAt(0).getBoundingClientRect();
    if (!r || r.width === 0 && r.height === 0) {
      setPillPos(p => ({ ...p, show: false }));
      return;
    }
    const top = (r.top - rootRect.top) + root.scrollTop + (r.height/2 - 20);
    const leftPill = (pageRect.right - rootRect.left) + root.scrollLeft + 24; // position pill aligned with shifted rail

    setPillPos({ top, left: leftPill, show: true });
  };

  // Store the selected range when making a comment or suggestion
  const storeSelectedRange = useCallback(() => {
    const selection = window.getSelection();
    if (selection.rangeCount > 0 && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      const selectedText = range.toString().trim();
      
      // Validate the range and selected text
      if (!selectedText || selectedText.length === 0) {
        return false;
      }
      
      // Check if the range is within editable content
      const pageContent = range.commonAncestorContainer.closest ? 
        range.commonAncestorContainer.closest('.page-content') : 
        range.commonAncestorContainer.parentNode?.closest?.('.page-content');
      
      if (!pageContent) {
        return false;
      }
      
      selectedRangeRef.current = range.cloneRange();
      return true;
    }
    return false;
  }, []);

  // Apply highlights to the document
  const applyHighlight = useCallback((range, id, type, text, status) => {
    if (!range || !id) return;

    // Remove an existing highlight for this id (safe re-apply)
    const existingHighlight = document.querySelector(
      `[data-${type === "comment" ? "comment-id" : "suggestededit-id"}="${id}"]`
    );
    if (existingHighlight) {
      const textContent = existingHighlight.textContent;
      const textNode = document.createTextNode(textContent);
      existingHighlight.parentNode.replaceChild(textNode, existingHighlight);
    }

    if (status === "deleted") {
      range.deleteContents();
      return;
    }

    // ---------- FIX: suggestededit must always have a wrapper we can select ----------
    if (type === "suggestededit") {
      const wrapper = document.createElement("span");                // FIX
      wrapper.className = "highlighted-text";                        // FIX
      wrapper.style.backgroundColor = "lightblue";                   // FIX
      wrapper.setAttribute("data-suggestededit-id", id);             // FIX
      wrapper.contentEditable = "false";                             // FIX

      if (status === "pending") {
        const delTag = document.createElement("del");
        delTag.textContent = range.toString();

        const insTag = document.createElement("ins");
        insTag.textContent = text;

        wrapper.appendChild(delTag);
        wrapper.appendChild(insTag);

        const frag = document.createDocumentFragment();
        frag.appendChild(wrapper);

        range.deleteContents();
        range.insertNode(frag);
        return;
      }

      if (status === "approved") {
        range.deleteContents();
        range.insertNode(document.createTextNode(text));
        return;
      }
    }
    // -------------------------------------------------------------------------------

    // Comments (and any non-pending suggestededit fallbacks)
    // Use safer approach to avoid Range.surroundContents() errors
    try {
      const span = document.createElement("span");
      span.style.backgroundColor = type === "comment" ? "lightgreen" : "lightblue";
      span.className = "highlighted-text";
      span.setAttribute(`data-${type === "comment" ? "comment-id" : "suggestededit-id"}`, id);
      span.contentEditable = "false";
      
      // Check if range can be safely surrounded
      if (range.commonAncestorContainer.nodeType === Node.TEXT_NODE || 
          (range.startContainer === range.endContainer && 
           range.startContainer.nodeType === Node.TEXT_NODE)) {
        range.surroundContents(span);
      } else {
        // Fallback: extract content and wrap it
        const contents = range.extractContents();
        span.appendChild(contents);
        range.insertNode(span);
      }
    } catch (error) {
      console.warn('Error applying highlight:', error);
      // Fallback: just insert a marker span
      const span = document.createElement("span");
      span.style.backgroundColor = type === "comment" ? "lightgreen" : "lightblue";
      span.className = "highlighted-text";
      span.setAttribute(`data-${type === "comment" ? "comment-id" : "suggestededit-id"}`, id);
      span.contentEditable = "false";
      span.textContent = range.toString();
      range.deleteContents();
      range.insertNode(span);
    }

    if (pagesContainerRef.current) {
      const updatedContent = pagesContainerRef.current.innerHTML;
      socket.emit("textChange", { docId: "template-editor", content: updatedContent });
    }
  }, [pagesContainerRef]);

  // Add a new floating element
  const addFloatingElement = useCallback((type, userData, text, position) => {
    if (!text.trim() || !position) return;

    const newId = `${type}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const userDisplayName = getUserDisplayName(userData);
    const newElement = {
      id: newId,
      user: userDisplayName,
      author: userDisplayName,
      email: userData?.email ?? null,
      userId: userData?.id ?? null,
      userEmail: userData?.email ?? null,
      text,
      timestamp: new Date().toISOString(),
      highlightedText: position.selectedText ?? '',
      selectedText: position.selectedText ?? '',
      avatar: userData?.avatar ?? null,
      replies: [],
      type: type === 'suggestededit' ? 'suggestededit' : 'comment',
      position,
      status: type === "comment" ? "open" : "pending",
      fragmentId: `fragment-${newId}`,
    };

    // Use functional update and notify parent with the latest array to avoid stale closures
    setFloatingElements((prev) => {
      if (prev.some(item => item.id === newId)) return prev;
      const updated = [...prev, newElement];

      // Emit to socket for real-time collaboration
      socket.emit("addDocElements", { docId: "template-editor", [type]: newElement });
      
      // Notify parent with the current snapshot
      if (onContentChange && typeof onContentChange === 'function') {
        onContentChange({
          action: 'add_element',
          elementType: type,
          element: newElement,
          allElements: updated
        });
      }

      return updated;
    });

    if (selectedRangeRef.current) {
      applyHighlight(
        selectedRangeRef.current, 
        newId, 
        type, 
        text, 
        type === "comment" ? "open" : "pending"
      );
      selectedRangeRef.current = null;
    }
  }, [applyHighlight, getUserDisplayName]);

  // Handle adding comments
  const handleAddComment = useCallback(() => {
    if (!storeSelectedRange()) return;
    
    const selection = window.getSelection();
    const range = selection.getRangeAt(0);
    const selectedText = range.toString();
    
    if (!selectedText.trim()) return;

    const rect = range.getBoundingClientRect();
    const editorRect = pagesContainerRef.current?.getBoundingClientRect();
    
    if (!editorRect) return;

    setCommentPosition({
      selectedText,
      top: rect.top - editorRect.top + pagesContainerRef.current.scrollTop,
      left: rect.left - editorRect.left + pagesContainerRef.current.scrollLeft,
    });
    setIsCommenting(true);
    setShowFloatingButton(false);
    
    // Clear any existing text
    setCommentText("");
  }, [storeSelectedRange, pagesContainerRef]);

  // Handle adding suggested edits
  const handleAddSuggestEdit = useCallback(() => {
    if (!storeSelectedRange()) return;
    
    const selection = window.getSelection();
    const range = selection.getRangeAt(0);
    const selectedText = range.toString();
    
    if (!selectedText.trim()) return;

    const rect = range.getBoundingClientRect();
    const editorRect = pagesContainerRef.current?.getBoundingClientRect();
    
    if (!editorRect) return;

    setSuggestEditPosition({
      selectedText,
      top: rect.top - editorRect.top + pagesContainerRef.current.scrollTop,
      left: rect.left - editorRect.left + pagesContainerRef.current.scrollLeft,
    });
    setIsSuggestingEdit(true);
    setShowFloatingButton(false);
    
    // Clear any existing text
    setSuggestEditText("");
  }, [storeSelectedRange, pagesContainerRef]);

  // Submit comment
  const handleSubmitComment = useCallback(() => {
    if (!commentText.trim() || !commentPosition) return;
    
    addFloatingElement("comment", user, commentText, commentPosition);
    setCommentPosition(null);
  }, [commentText, commentPosition, user, addFloatingElement]);

  // Submit suggested edit
  const handleSubmitSuggestEdit = useCallback(() => {
    if (!suggestEditText.trim() || !suggestEditPosition) return;
    
    addFloatingElement("suggestededit", user, suggestEditText, suggestEditPosition);
    setSuggestEditPosition(null);
  }, [suggestEditText, suggestEditPosition, user, addFloatingElement]);

  // Cancel floating element creation
  const cancelFloatingElement = useCallback(() => {
    setIsCommenting(false);
    setIsSuggestingEdit(false);
    setCommentText("");
    setSuggestEditText("");
    setCommentPosition(null);
    setSuggestEditPosition(null);
    selectedRangeRef.current = null;
  }, []);

  // Approve suggested edit
  const approveSuggestedEdit = useCallback((id) => {
    console.log("Approving suggested edit:", id);
    const suggestedEdit = floatingElementsRef.current.find((edit) => edit.id === id);
    if (!suggestedEdit) {
      console.error("Suggested edit not found:", id);
      return;
    }

    const wrapper = document.querySelector(`[data-suggestededit-id="${id}"]`);
    if (!wrapper) {
      console.warn("No visual wrapper found for suggested edit:", id);
    }

    try {
      const { text } = suggestedEdit;

      // Replace wrapper with final approved text if wrapper exists
      if (wrapper) {
        const textNode = document.createTextNode(text);
        wrapper.parentNode.replaceChild(textNode, wrapper);
      }

      if (pagesContainerRef.current) {
        const updatedContent = pagesContainerRef.current.innerHTML;
        socket.emit("textChange", { docId: "template-editor", content: updatedContent });
      }

      // Emit status update
      socket.emit("updateSuggestedEditStatus", { docId: "template-editor", suggestededitId: id, status: "approved" });

      // Update local state
      setFloatingElements((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: "approved" } : item
        )
      );

      console.log("Successfully approved suggested edit:", id);
    } catch (error) {
      console.error("Error approving suggested edit:", error);
    }
  }, [pagesContainerRef]);

  // Decline suggested edit
  const declineSuggestedEdit = useCallback((id) => {
    console.log("Declining suggested edit:", id);
    const suggestedEdit = floatingElementsRef.current.find((edit) => edit.id === id);
    if (!suggestedEdit) {
      console.error("Suggested edit not found:", id);
      return;
    }

    const wrapper = document.querySelector(`[data-suggestededit-id="${id}"]`);
    if (!wrapper) {
      console.warn("No visual wrapper found for suggested edit:", id);
    }

    try {
      const { selectedText } = suggestedEdit;

      // Restore original text and remove wrapper if wrapper exists
      if (wrapper) {
        const textNode = document.createTextNode(selectedText || wrapper.textContent);
        wrapper.parentNode.replaceChild(textNode, wrapper);
      }

      if (pagesContainerRef.current) {
        const updatedContent = pagesContainerRef.current.innerHTML;
        socket.emit("textChange", { docId: "template-editor", content: updatedContent });
      }

      // Emit status update
      socket.emit("updateSuggestedEditStatus", { docId: "template-editor", suggestededitId: id, status: "declined" });

      // Update local state
      setFloatingElements((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: "declined" } : item
        )
      );

      console.log("Successfully declined suggested edit:", id);
    } catch (error) {
      console.error("Error declining suggested edit:", error);
    }
  }, [pagesContainerRef]);

  // Reply to comment
  const replyComment = useCallback((userData, commentId) => {
    if (!replyText.trim()) {
      console.warn("Cannot reply with empty text");
      return;
    }

    const userDisplayName = getUserDisplayName(userData);

    console.log("Adding reply to comment:", commentId, "by user:", userDisplayName);

    const reply = {
      id: `reply-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      // Standardized reply format for both systems
      user: userDisplayName,
      email: userData?.email || null,
      text: replyText,
      timestamp: new Date().toISOString(),
      avatar: userData?.avatar || null,
      // Additional fields for full compatibility
      author: userDisplayName,
      userId: userData?.id || null,
      userEmail: userData?.email || null,
    };

    // Emit to socket - use template-specific reply event
    socket.emit("addTemplateCommentReply", { templateId: "template-editor", commentId, reply });

    // Update local state
    setFloatingElements((prev) =>
      prev.map((item) =>
        item.id === commentId
          ? { ...item, replies: [...item.replies, reply] }
          : item
      )
    );

    setReplyText("");
    setActiveReplyId(null);
    
    console.log("Successfully added reply to comment:", commentId);
  }, [replyText, getUserDisplayName]);

  // Reply to suggested edit
  const replySuggestedEdit = useCallback((userData, suggestededitId) => {
    if (!replyText.trim()) {
      console.warn("Cannot reply with empty text");
      return;
    }

    const userDisplayName = getUserDisplayName(userData);

    console.log("Adding reply to suggested edit:", suggestededitId, "by user:", userDisplayName);

    const reply = {
      id: `reply-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      // Standardized reply format for both systems
      user: userDisplayName,
      email: userData?.email || null,
      text: replyText,
      timestamp: new Date().toISOString(),
      avatar: userData?.avatar || null,
      // Additional fields for full compatibility
      author: userDisplayName,
      userId: userData?.id || null,
      userEmail: userData?.email || null,
    };

    // Emit to socket - use template-specific reply event
    socket.emit("addTemplateSuggestionReply", { templateId: "template-editor", suggestionId: suggestededitId, reply });

    // Update local state
    setFloatingElements((prev) =>
      prev.map((item) =>
        item.id === suggestededitId
          ? { ...item, replies: [...item.replies, reply] }
          : item
      )
    );

    setReplyText("");
    setActiveReplyId(null);
    
    console.log("Successfully added reply to suggested edit:", suggestededitId);
  }, [replyText, getUserDisplayName]);

  // Delete floating element
  const deleteFloatingElement = useCallback((elementId, elementType) => {
    if (elementType === 'suggestededit') {
      const wrapper = document.querySelector(`[data-suggestededit-id="${elementId}"]`);
      const suggestedEdit = floatingElementsRef.current.find(edit => edit.id === elementId);

      if (wrapper && suggestedEdit) {
        const restoreText = suggestedEdit.status === 'pending'
          ? (suggestedEdit.selectedText || wrapper.textContent)
          : wrapper.textContent;

        wrapper.parentNode.replaceChild(document.createTextNode(restoreText), wrapper);
      }
    }

    // Use functional update to avoid stale closure issues
    setFloatingElements(prevElements => {
      // Safety check - ensure we're not filtering an empty array
      if (!prevElements || prevElements.length === 0) {
        return prevElements;
      }
      
      // Check if the element actually exists before filtering
      const elementExists = prevElements.some(el => el.id === elementId);
      if (!elementExists) {
        return prevElements;
      }
      
      const updatedElements = prevElements.filter(el => el.id !== elementId);
      
      // Deferred parent callback to avoid race conditions
      setTimeout(() => {
        if (onContentChange && typeof onContentChange === 'function') {
          onContentChange({
            action: 'remove_element',
            elementType: elementType,
            elementId: elementId,
            allElements: updatedElements
          });
        }
      }, 0);
      
      return updatedElements;
    });
    
    const selector = elementType === 'comment' 
      ? `[data-comment-id="${elementId}"]`
      : `[data-suggestededit-id="${elementId}"]`;
    
    const highlights = pagesContainerRef.current?.querySelectorAll(selector);
    highlights?.forEach(highlight => {
      const textContent = highlight.textContent;
      const textNode = document.createTextNode(textContent);
      highlight.parentNode.replaceChild(textNode, highlight);
    });
    
    // Use template-specific removal events
    if (elementType === 'comment') {
      socket.emit("removeTemplateComment", { templateId: "template-editor", commentId: elementId });
    } else {
      socket.emit("removeTemplateSuggestion", { templateId: "template-editor", suggestionId: elementId });
    }
    
    if (pagesContainerRef.current) {
      const updatedContent = pagesContainerRef.current.innerHTML;
      socket.emit("textChange", { docId: "template-editor", content: updatedContent });
    }
  }, [pagesContainerRef, onContentChange]);

  // Handle floating element click
  const handleFloatingElementClick = useCallback((elementId, elementType) => {
    setActiveItemId(elementId);
  }, []);

  // Reconstruct highlights on other clients
  const reconstructHighlight = useCallback((element, type) => {
    if (!element || !element.selectedText || !element.selectedText.trim()) return;
    const editor = pagesContainerRef.current;
    if (!editor) return;

    const existingHighlight = document.querySelector(
      `[data-${type === "comment" ? "comment-id" : "suggestededit-id"}="${element.id}"]`
    );
    if (existingHighlight) return;

    const exactText = element.selectedText.trim();
    const textNodes = [];
    
    function findTextNodes(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        textNodes.push(node);
      } else {
        for (let child of node.childNodes) {
          findTextNodes(child);
        }
      }
    }
    
    findTextNodes(editor);

    for (const node of textNodes) {
      const nodeText = node.textContent;
      const matchIndex = nodeText.indexOf(exactText);
      if (matchIndex !== -1) {
        const range = document.createRange();
        range.setStart(node, matchIndex);
        range.setEnd(node, matchIndex + exactText.length);
        applyHighlight(range, element.id, type, element.text, element.status);
        return;
      }
    }
  }, [applyHighlight, pagesContainerRef]);

  // Debounced selection change for floating toolbar
  const selectionTimerRef = useRef(null);
  const handleSelectionChange = useCallback(() => {
    // If focus is inside the rail, ignore selection changes
    const ae = document.activeElement;
    if (ae && (ae.closest?.('.doc-rail') || ae.closest?.('.selection-pill'))) {
      return;
    }
    const root = pagesContainerRef.current;
    const selection = window.getSelection();
    if (!root || !selection) {
      setShowFloatingButton(false);
      return;
    }

    if (selectionTimerRef.current) {
      clearTimeout(selectionTimerRef.current);
      selectionTimerRef.current = null;
    }

    // Debounce to wait until user finishes selecting (mouseup)
    selectionTimerRef.current = setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        setShowFloatingButton(false);
        return;
      }

      const range = sel.getRangeAt(0);
      let containerNode = range.commonAncestorContainer;
      if (containerNode.nodeType === Node.TEXT_NODE) containerNode = containerNode.parentNode;

      // Only show if selection is within a page content (exclude header/footer)
      const inPageContent = containerNode?.closest?.('.page-content');
      const inHeader = containerNode?.closest?.('.page-header');
      const inFooter = containerNode?.closest?.('.page-footer');
      if (!inPageContent || inHeader || inFooter) {
        setShowFloatingButton(false);
        return;
      }

      const rect = range.getBoundingClientRect();
      const editorRect = root.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) {
        setShowFloatingButton(false);
        return;
      }

      setFloatingButtonPosition({
        top: rect.bottom - editorRect.top + root.scrollTop + 6,
        left: rect.left - editorRect.left + root.scrollLeft,
      });
      setShowFloatingButton(true);
    }, 120);
  }, [pagesContainerRef]);

  // Handle selection change events with new Google Docs-like UI
  useEffect(() => {
    const onSel = () => { recomputeRail(); handleSelectionChange(); };
    const onScroll = () => { recomputeRail(); };
    const onResize = () => { recomputeRail(); };

    document.addEventListener('selectionchange', onSel);
    pagesContainerRef.current?.addEventListener('scroll', onScroll);
    window.addEventListener('resize', onResize);

    // initial
    setTimeout(recomputeRail, 0);

    return () => {
      document.removeEventListener('selectionchange', onSel);
      pagesContainerRef.current?.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [handleSelectionChange, pagesContainerRef]);

  // Socket event handlers for real-time collaboration
  useEffect(() => {
    const processedElementIds = new Set();
    
    // Join template editor room
    socket.emit("joinTemplateEditor", { 
      userId: user?.id || "anonymous", 
      userName: getUserDisplayName(user) 
    });
    
    const handleReceiveTemplateComment = ({ comment }) => {
      if (comment && !processedElementIds.has(comment.id)) {
        processedElementIds.add(comment.id);
        
        setFloatingElements((prev) => {
          if (prev.some(item => item.id === comment.id)) {
            return prev;
          }
          return [...prev, comment];
        });
        
        setTimeout(() => {
          reconstructHighlight(comment, "comment");
        }, 100);
      }
    };

    const handleReceiveTemplateSuggestion = ({ suggestion }) => {
      if (suggestion && !processedElementIds.has(suggestion.id)) {
        processedElementIds.add(suggestion.id);
        
        setFloatingElements((prev) => {
          if (prev.some(item => item.id === suggestion.id)) {
            return prev;
          }
          return [...prev, suggestion];
        });
        
        setTimeout(() => {
          reconstructHighlight(suggestion, "suggestededit");
        }, 100);
      }
    };

    // Remove previous listeners to prevent duplication
    socket.off("receiveTemplateComment");
    socket.off("receiveTemplateSuggestion");
    socket.off("receiveTemplateCommentReply");
    socket.off("receiveTemplateSuggestionReply");
    socket.off("templateCommentRemoved");
    socket.off("templateSuggestionRemoved");

    // Add new template-specific listeners
    socket.on("receiveTemplateComment", handleReceiveTemplateComment);
    socket.on("receiveTemplateSuggestion", handleReceiveTemplateSuggestion);

    // For comment replies
    socket.on("receiveTemplateCommentReply", ({ commentId, reply }) => {
      setFloatingElements((prev) => {
        const existingComment = prev.find(item => item.id === commentId);
        if (existingComment && existingComment.replies.some(r => r.id === reply.id)) {
          return prev;
        }
        return prev.map((comment) =>
          comment.id === commentId
            ? { ...comment, replies: [...comment.replies, reply] }
            : comment
        );
      });
    });

    // For suggestion replies
    socket.on("receiveTemplateSuggestionReply", ({ suggestionId, reply }) => {
      setFloatingElements((prev) => {
        const existingEdit = prev.find(item => item.id === suggestionId);
        if (existingEdit && existingEdit.replies.some(r => r.id === reply.id)) {
          return prev;
        }
        return prev.map((suggestion) =>
          suggestion.id === suggestionId
            ? { ...suggestion, replies: [...suggestion.replies, reply] }
            : suggestion
        );
      });
    });

    socket.on("templateCommentRemoved", ({ commentId }) => {
      setFloatingElements((prev) => 
        prev.filter((element) => element.id !== commentId)
      );
    });

    socket.on("templateSuggestionRemoved", ({ suggestionId }) => {
      setFloatingElements((prev) => 
        prev.filter((element) => element.id !== suggestionId)
      );
    });

    return () => {
      socket.off("receiveTemplateComment");
      socket.off("receiveTemplateSuggestion");
      socket.off("receiveTemplateCommentReply");
      socket.off("receiveTemplateSuggestionReply");
      socket.off("templateCommentRemoved");
      socket.off("templateSuggestionRemoved");
    };
  }, [reconstructHighlight, getUserDisplayName, user]);

  // Handle clicks to hide floating button when clicking elsewhere
  const handleEditorClick = useCallback((e) => {
    // Don't hide if clicking on the rail or pill
    if (e.target.closest(".doc-rail") || e.target.closest(".selection-pill")) {
      return;
    }
    
    // Don't hide if clicking on the toolbar itself
    if (!e.target.closest(".quick-access-toolbar")) {
      const selection = window.getSelection();
      if (!selection.rangeCount || selection.isCollapsed) {
        setShowFloatingButton(false);
        setPillPos(prev => ({ ...prev, show: false }));
      }
    }
  }, []);

  return {
    // State
    floatingElements,
    isCommenting,
    isSuggestingEdit,
    commentText,
    suggestEditText,
    commentPosition,
    suggestEditPosition,
    activeItemId,
    activeReplyId,
    replyText,
    showFloatingButton,
    floatingButtonPosition,
    showFloatingElements,

    // Setters
    setCommentText,
    setSuggestEditText,
    setActiveReplyId,
    setReplyText,
    setActiveItemId,

    // Handlers
    handleAddComment,
    handleAddSuggestEdit,
    handleSubmitComment,
    handleSubmitSuggestEdit,
    cancelFloatingElement,
    approveSuggestedEdit,
    declineSuggestedEdit,
    replyComment,
    replySuggestedEdit,
    deleteFloatingElement,
    handleFloatingElementClick,
    handleEditorClick,
    handleSelectionChange,

    // Components
    FloatingToolbar: () => (
      pillPos.show && (
        <div
          className="selection-pill"
          style={{ top: pillPos.top, left: pillPos.left }}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
        >
          <button 
            type="button"
            title="Comment" 
            onClick={(e) => { 
              e.stopPropagation(); 
              handleAddComment(); 
            }}
          >
            <i className="bi bi-chat-left-text"></i>
          </button>
          <button 
            type="button"
            title="Suggest edit" 
            onClick={(e) => { 
              e.stopPropagation(); 
              handleAddSuggestEdit(); 
            }}
          >
            <i className="bi bi-pencil-square"></i>
          </button>
          {handleMakeEditable && (
            <button 
              type="button"
              title="Toggle Lock" 
              onClick={(e) => { 
                e.stopPropagation(); 
                handleMakeEditable(); 
              }}
            >
              <i className="bi bi-lock"></i>
            </button>
          )}
        </div>
      )
    ),

    RailComposer: () => {
      if (!isCommenting && !isSuggestingEdit) return null;
      const selText = (isCommenting ? commentPosition?.selectedText : suggestEditPosition?.selectedText) || '';
      return (
        <div className="doc-rail__card doc-rail__composer">
          <div className="doc-rail__chip">{selText}</div>
          <Form.Control
            as="textarea"
            rows={3}
            value={isCommenting ? commentText : suggestEditText}
            placeholder={isCommenting ? "Add your comment…" : "Suggest your edit…"}
            onChange={(e) => isCommenting ? setCommentText(e.target.value) : setSuggestEditText(e.target.value)}
            autoFocus
          />
          <div className="mt-2 d-flex gap-2">
            {isCommenting ? (
              <Button type="button" size="sm" onClick={handleSubmitComment} disabled={!commentText.trim()}>Comment</Button>
            ) : (
              <Button type="button" size="sm" onClick={handleSubmitSuggestEdit} disabled={!suggestEditText.trim()}>Suggest</Button>
            )}
            <Button type="button" size="sm" variant="secondary" onClick={cancelFloatingElement}>Cancel</Button>
          </div>
        </div>
      );
    },

    RightRail: () => {
      const documentRenderer = document.querySelector('.document-renderer');
      const isTOCCollapsed = documentRenderer && documentRenderer.classList.contains('toc-collapsed');
      
      return (
        <div
          className={`doc-rail ${isTOCCollapsed ? 'extended' : ''}`}
          style={{
            left: railMetrics.left,
            width: railMetrics.width,
            display: (floatingElements.length > 0 || isCommenting || isSuggestingEdit) ? 'block' : 'none'
          }}
          onMouseDown={(e) => { e.stopPropagation(); }}
          onClick={(e) => { e.stopPropagation(); }}
        >
        {/* Composer lives at the top when active */}
        { (isCommenting || isSuggestingEdit) && (
          <div className="doc-rail__card doc-rail__composer">
            <div className="doc-rail__chip">
              {(isCommenting ? commentPosition?.selectedText : suggestEditPosition?.selectedText) || ''}
            </div>
            <Form.Control
              as="textarea"
              rows={3}
              value={isCommenting ? commentText : suggestEditText}
              placeholder={isCommenting ? "Add your comment…" : "Suggest your edit…"}
              onChange={(e) => {
                const value = e.target.value;
                if (isCommenting) {
                  setCommentText(value);
                } else {
                  setSuggestEditText(value);
                }
                // Auto-resize textarea
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(e.target.scrollHeight, 150) + 'px';
              }}
              autoFocus
              onFocus={(e) => {
                e.stopPropagation();
                // Ensure cursor is at the end of text
                const textLength = e.target.value.length;
                e.target.setSelectionRange(textLength, textLength);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{ minHeight: '50px', resize: 'none' }}
            />
            <div className="mt-2 d-flex gap-2">
              {isCommenting ? (
                <Button 
                  type="button"
                  size="sm" 
                  onClick={handleSubmitComment}
                  disabled={!commentText.trim()}
                >
                  Comment
                </Button>
              ) : (
                <Button 
                  type="button"
                  size="sm" 
                  onClick={handleSubmitSuggestEdit}
                  disabled={!suggestEditText.trim()}
                >
                  Suggest
                </Button>
              )}
              <Button 
                type="button"
                size="sm" 
                variant="secondary" 
                onClick={cancelFloatingElement}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) }

        {/* COMMENTS */}
        {floatingElements.filter(el => el.type === 'comment').map(comment => (
          <div
            key={comment.id}
            className="doc-rail__card"
            onClick={() => handleFloatingElementClick(comment.id, 'comment')}
          >
            {user?.id === comment.userId && (
              <button
                type="button"
                className="btn btn-sm btn-outline-danger float-end"
                onClick={(e) => { 
                  e.stopPropagation(); 
                  deleteFloatingElement(comment.id, 'comment'); 
                }}
              >
                <i className="bi bi-trash"></i>
              </button>
            )}
            <div className="mb-2">
              <strong>{comment.user}</strong>
              <div className="doc-rail__chip">{comment.selectedText}</div>
            </div>
            <div>{comment.text}</div>

            {/* Replies */}
            {comment.replies.length > 0 && (
              <div className="reply-section">
                {comment.replies.map(r => (
                  <div key={r.id} className="reply-item">
                    <strong>{r.user}:</strong> {r.text}
                  </div>
                ))}
              </div>
            )}

          </div>
        ))}

        {/* SUGGESTED EDITS */}
        {floatingElements.filter(el => el.type === 'suggestededit').map(edit => (
          <div
            key={edit.id}
            className="doc-rail__card"
            onClick={() => handleFloatingElementClick(edit.id, 'suggestededit')}
          >
            {user?.id === edit.userId && (
              <button
                type="button"
                className="btn btn-sm btn-outline-danger float-end"
                onClick={(e) => { 
                  e.stopPropagation(); 
                  deleteFloatingElement(edit.id, 'suggestededit'); 
                }}
              >
                <i className="bi bi-trash"></i>
              </button>
            )}
            <div className="mb-2">
              <strong>{edit.user}</strong>
              <div className="doc-rail__chip">{edit.selectedText}</div>
            </div>

            <div className="mb-2">
              <div><strong>Original:</strong> {edit.selectedText}</div>
              <div><strong>Suggested:</strong> {edit.text}</div>
            </div>

          </div>
        ))}
        </div>
      );
    }
  };
};

export default CommentEditSystem;
