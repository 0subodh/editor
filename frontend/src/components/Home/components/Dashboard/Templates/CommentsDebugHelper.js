import React, { useState } from 'react';
import axios from 'axios';
import { Button, Input, Card, Typography, Space } from 'antd';

const { Title, Text, Paragraph } = Typography;
const { TextArea } = Input;

const CommentsDebugHelper = () => {
  const [templateId, setTemplateId] = useState('');
  const [debugData, setDebugData] = useState(null);
  const [loading, setLoading] = useState(false);

  const fetchTemplateDebug = async () => {
    if (!templateId.trim()) {
      alert('Please enter a template ID');
      return;
    }

    setLoading(true);
    try {
      const response = await axios.get(`/api/debug_template_comments/${templateId}`);
      setDebugData(response.data);
      console.log('🔍 Template Debug Data:', response.data);
    } catch (error) {
      console.error('Error fetching template debug:', error);
      setDebugData({ error: error.response?.data?.error || error.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card title="Template Comments Debug Helper" style={{ margin: '20px' }}>
      <Space direction="vertical" style={{ width: '100%' }}>
        <div>
          <Text strong>Template ID:</Text>
          <Input
            placeholder="Enter template ID to debug"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            style={{ marginTop: 8 }}
          />
        </div>
        
        <Button 
          type="primary" 
          onClick={fetchTemplateDebug}
          loading={loading}
        >
          Debug Template
        </Button>

        {debugData && (
          <Card title="Debug Results" size="small">
            <Space direction="vertical" style={{ width: '100%' }}>
              {debugData.error ? (
                <Text type="danger">Error: {debugData.error}</Text>
              ) : (
                <>
                  <div>
                    <Text strong>Template Name:</Text> {debugData.name}
                  </div>
                  
                  <div>
                    <Text strong>Debug Info:</Text>
                    <ul>
                      <li>Has Content: {debugData.debug.hasContent ? '✅' : '❌'}</li>
                      <li>Has Comments: {debugData.debug.hasComments ? '✅' : '❌'}</li>
                      <li>Content Length: {debugData.debug.contentLength}</li>
                      <li>Comments Length: {debugData.debug.commentsLength}</li>
                    </ul>
                  </div>

                  {debugData.comments && (
                    <div>
                      <Text strong>Comments Data:</Text>
                      <TextArea
                        value={JSON.stringify(debugData.comments, null, 2)}
                        rows={10}
                        readOnly
                      />
                    </div>
                  )}

                  {debugData.content && (
                    <div>
                      <Text strong>Content Data:</Text>
                      <TextArea
                        value={JSON.stringify(debugData.content, null, 2)}
                        rows={6}
                        readOnly
                      />
                    </div>
                  )}
                </>
              )}
            </Space>
          </Card>
        )}
      </Space>
    </Card>
  );
};

export default CommentsDebugHelper;