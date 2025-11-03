import React, { useState, useCallback } from 'react';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.css';
import './HeaderLogoUpload.css';

const HeaderLogoUpload = ({ 
  pageId, 
  header, 
  onLogoUpload, 
  onLogoRemove 
}) => {
  const [isUploading, setIsUploading] = useState(false);

  // Handle header logo upload
  const handleHeaderImageUpload = useCallback(async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    setIsUploading(true);
    const previewUrl = URL.createObjectURL(file);

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.src = reader.result;
      img.onload = () => {
        // Calculate scaled dimensions to fit in header
        const maxHeight = 40; // Maximum height for header image
        const scale = maxHeight / img.height;
        const scaledWidth = img.width * scale;

        // Call the parent component's upload handler
        onLogoUpload({
          file,
          preview: previewUrl,
          width: scaledWidth,
          height: maxHeight
        });

        setIsUploading(false);
      };
    };
    reader.readAsDataURL(file);
  }, [onLogoUpload]);

  // Handle logo removal
  const handleRemoveLogo = useCallback(() => {
    onLogoRemove();
  }, [onLogoRemove]);

  return (
    <div className="header-logo-container" style={{ position: 'relative', minHeight: '30px' }}>
      {/* Logo display */}
      {header?.logo?.preview && (
        <img
          src={header.logo.preview}
          style={{
            height: `${header.logo.height}px`,
            width: `${header.logo.width}px`,
            marginRight: '10px',
            display: 'inline-block',
            verticalAlign: 'middle',
            maxHeight: '40px',
            maxWidth: '150px',
            objectFit: 'contain'
          }}
          alt="Header Logo"
        />
      )}

      {/* Upload and Remove buttons */}
      <div 
        className="header-logo-buttons" 
        style={{ 
          position: 'absolute', 
          right: '5px', 
          top: '2px',
          display: 'flex',
          gap: '3px',
          zIndex: 1000,
          pointerEvents: 'auto'
        }}
      >
        {/* Hidden file input */}
        <input
          type="file"
          id={`header-image-${pageId}`}
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleHeaderImageUpload}
          disabled={isUploading}
        />
        
        {/* Remove Logo button */}
        <button
          type="button"
          className="btn btn-light btn-sm"
          style={{
            padding: '1px 6px',
            fontSize: '10px',
            cursor: 'pointer',
            zIndex: 1001,
            position: 'relative',
            pointerEvents: 'auto'
          }}
          onClick={handleRemoveLogo}
          title="Remove Logo"
        >
          <i className="bi bi-x-circle"></i> Remove
        </button>

        {/* Add Logo button */}
        <button
          type="button"
          className="btn btn-light btn-sm"
          style={{
            padding: '1px 6px',
            fontSize: '10px',
            zIndex: 1001,
            position: 'relative',
            pointerEvents: 'auto',
            cursor: 'pointer'
          }}
          onClick={() => document.getElementById(`header-image-${pageId}`).click()}
          disabled={isUploading}
          title="Add Logo"
        >
          <i className="bi bi-image"></i> 
          {isUploading ? 'Uploading...' : 'Add Logo'}
        </button>
      </div>
    </div>
  );
};

export default HeaderLogoUpload;
