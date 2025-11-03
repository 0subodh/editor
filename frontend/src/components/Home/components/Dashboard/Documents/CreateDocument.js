import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { successAlert, errorAlert, toastAlert } from '../../../../../utils/alerts';
import { 
  Card, Form, Input, Button, Select, DatePicker, Row, Col, 
  Tag, Typography, Alert, Divider, Table, Space, Tabs, 
  Badge, Dropdown, Modal, Empty, Tooltip 
} from 'antd';
import { 
  PlusOutlined, CloseOutlined, FileTextOutlined, 
  UserOutlined, TeamOutlined, SettingOutlined, 
  FileTextTwoTone, TeamOutlined as TeamOutlinedTwo, 
  EditOutlined, FileSearchOutlined, LeftOutlined, 
  RightOutlined, DownOutlined, DeleteOutlined,
  InfoCircleOutlined, SaveOutlined 
} from '@ant-design/icons';
import TemplateEditor from '../Templates/TemplateEditor/TemplateEditor';

const { Option } = Select;
const { TextArea } = Input;
const { Title, Text } = Typography;

const roleColors = {
  author: 'gold',
  editor: 'blue',
  commenter: 'green',
  viewer: 'default'
};

const CreateDocument = ({ navigate, user, users, templates, template }) => {
  const [form] = Form.useForm();
  const [activeTab, setActiveTab] = useState("basicInfo");
  const [tasks, setTasks] = useState([{ title: '', description: '', dueDate: null }]);
  const [participants, setParticipants] = useState([]);
  const [contentData, setContentData] = useState(null);
  const [tabStatus, setTabStatus] = useState({
    basicInfo: "incomplete",
    tasks: "incomplete",
    participants: "incomplete",
    content: "incomplete",
    review: "incomplete"
  });

  // Filter templates to only show published and pending_revision status
  const availableTemplates = templates.filter(template => 
    template.status === 'published' || template.status === 'pending_revision'
  );

  // Filter out current user from selectable users
  const selectableUsers = users.filter(u => u.id !== user.id);

  useEffect(() => {
    if (template?.id) {
      form.setFieldsValue({
        templateId: template.id
      });
    }
  }, [template, form]);

  // Validate fields on tab change
  const validateTabFields = async (tab) => {
    try {
      const tabFieldMapping = {
        basicInfo: ['title'],
        tasks: [], // We'll handle tasks validation separately
        participants: [], // Participants are optional
        content: [], // Content tab doesn't have form fields to validate
        settings: [], // Settings are optional
        review: [] // Review tab doesn't have form fields to validate
      };

      const fields = tabFieldMapping[tab];
      
      if (tab === 'tasks') {
        // Validate tasks - at least one task with a title is required
        const hasValidTasks = tasks.some(task => task.title && task.title.trim() !== '');
        if (!hasValidTasks) {
          setTabStatus(prev => ({ ...prev, [tab]: "incomplete" }));
          return false;
        }
        setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
        return true;
      }

      if (!fields || fields.length === 0) {
        setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
        return true;
      }

      await form.validateFields(fields);
      setTabStatus(prev => ({ ...prev, [tab]: "complete" }));
      return true;
    } catch (error) {
      console.log("Validation error:", error);
      setTabStatus(prev => ({ ...prev, [tab]: "incomplete" }));
      return false;
    }
  };

  // Navigation between tabs
  const navigateToTab = (direction) => {
    const tabs = ["basicInfo", "tasks", "participants", "content", "review"];
    const currentIndex = tabs.indexOf(activeTab);
    
    if (direction === 'next' && currentIndex < tabs.length - 1) {
      const nextTab = tabs[currentIndex + 1];
      handleTabChange(nextTab);
    } else if (direction === 'prev' && currentIndex > 0) {
      const prevTab = tabs[currentIndex - 1];
      handleTabChange(prevTab);
    }
  };

  const handleTabChange = async (key) => {
    if (activeTab) {
      await validateTabFields(activeTab);
    }
    
    if (tabStatus[key] === "incomplete" && 
        (key === "participants" || key === "content" || key === "settings" || key === "review")) {
      setTabStatus(prev => ({ ...prev, [key]: "complete" }));
    }
    
    setActiveTab(key);
  };

  // Get tab status badge color
  const getTabStatusColor = (tabKey) => {
    return tabStatus[tabKey] === "complete" ? "success" : "error";
  };

  // Handle task operations
  const addTask = () => {
    setTasks([...tasks, { title: '', description: '', dueDate: null }]);
  };

  const removeTask = (index) => {
    if (tasks.length > 1) {
      const newTasks = tasks.filter((_, i) => i !== index);
      setTasks(newTasks);
    }
  };

  const updateTask = (index, field, value) => {
    const newTasks = [...tasks];
    newTasks[index] = { ...newTasks[index], [field]: value };
    setTasks(newTasks);
  };

  // Handle participant operations
  const addParticipant = (userId) => {
    const user = users.find(u => u.id === userId);
    if (user && !participants.some(p => p.userId === userId)) {
      setParticipants([...participants, { userId, role: 'viewer' }]);
    }
  };

  const removeParticipant = (userId) => {
    setParticipants(participants.filter(p => p.userId !== userId));
  };

  const updateParticipantRole = (userId, role) => {
    setParticipants(participants.map(p => 
      p.userId === userId ? { ...p, role } : p
    ));
  };

  // Handle form submission
  const handleSubmit = () => {
    form
      .validateFields()
      .then(values => {
        // Ensure current user is included as author
        const allParticipants = [
          { userId: user.id, role: 'author' },
          ...participants
        ];
        
        // Filter out empty tasks
        const validTasks = tasks.filter(task => task.title && task.title.trim() !== '');
        
        form.resetFields();
        setTasks([{ title: '', description: '', dueDate: null }]);
        setParticipants([]);
        setContentData(null);
        setActiveTab("basicInfo");
        setTabStatus({
          basicInfo: "incomplete",
          tasks: "incomplete",
          participants: "incomplete",
          content: "incomplete",
          review: "incomplete"
        });
        
        handleDocumentFormSubmit({
          ...values,
          tasks: validTasks,
          participants: allParticipants,
          content: contentData
        });
      })
      .catch(info => {
        console.log('Validate Failed:', info);
      });
  };

const handleDocumentFormSubmit = async (values) => {
  if (!user) return;

  try {    
    let templateContent = null;
    // Find template content if templateId is provided
    if (values.templateId) {
      const template = templates.find(template => template.id === values.templateId);
      if (template && template.content) {
        try {
          const parsedContent = JSON.parse(template.content);
          templateContent = parsedContent.content || null;
        } catch (parseError) {
          console.error('Error parsing template content:', parseError);
          templateContent = null;
        }
      }
    }

    // Prepare the document data with all fields
    const documentData = {
      title: values.title || `Untitled Document - ${new Date().toLocaleDateString()}`,
      created_by: user.id,
      template_id: values.templateId || null,
      content: values.content || templateContent, // Use content tab data first, then template content
      tasks: values.tasks
        ? values.tasks
            .filter(task => task.title) // Only include tasks with titles
            .map(task => ({
              title: task.title,
              description: task.description || null,
              due_date: task.dueDate ? task.dueDate.format('YYYY-MM-DD HH:mm') : null,
              created_by: user.id
            }))
        : [],
      // Only include other participants - backend will add creator as author
      participants: (values.participants || []).map(p => ({
        user_id: p.userId,
        role: p.role
      }))
    };

    const documentResponse = await axios.post('/api/create-document', documentData);

    if (documentResponse.data.success) {
      successAlert('Document Created','Your new document has been created successfully.');
      navigate(`/document/${documentResponse.data.document_id}`);
    }
  } catch (error) {
    errorAlert('Failed to Create Document', error.response?.data?.message || 'There was an error creating your document. Please try again.');
  }
};

  // Tab navigation buttons
  const renderTabNavButtons = () => (
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
      <Space>
        <Button 
          icon={<LeftOutlined />} 
          onClick={() => navigateToTab('prev')}
          disabled={activeTab === "basicInfo"}
        >
          Previous
        </Button>
        <Button 
          type="primary" 
          onClick={() => navigateToTab('next')}
          disabled={activeTab === "review"}
        >
          Next <RightOutlined />
        </Button>
        {activeTab === "review" && (
          <Button 
            type="primary" 
            icon={<SaveOutlined />}
            onClick={handleSubmit}
          >
            Create Document
          </Button>
        )}
      </Space>
    </div>
  );

  // Basic information tab content
  const renderBasicInfoTab = () => (
    <Card bordered={false} title="Basic Document Information">
      <Form.Item
        name="title"
        label="Document Title"
        rules={[{ required: true, message: 'Please enter a document title' }]}
      >
        <Input placeholder="Enter document title" size="large" />
      </Form.Item>

      <Form.Item
        name="templateId"
        label="Template"
      >
        <Select 
          placeholder="Select a template (optional)"
          showSearch
          optionFilterProp="children"
          filterOption={(input, option) =>
            option.children.toLowerCase().indexOf(input.toLowerCase()) >= 0
          }
        >
          {availableTemplates.map(template => (
            <Option key={template.id} value={template.id}>
              <div>
                <span>{template.name}</span>
                <Tag 
                  color={template.status === 'published' ? 'green' : 'orange'}
                  style={{ marginLeft: 8, fontSize: '10px' }}
                >
                  {template.status === 'published' ? 'Published' : 'Revision'}
                </Tag>
              </div>
            </Option>
          ))}
        </Select>
      </Form.Item>
    </Card>
  );

  // Tasks tab content
  const renderTasksTab = () => (
    <Card 
      bordered={false} 
      title={
        <span>
          Document Tasks 
          <Tooltip title="Define the tasks or sections that need to be completed for this document">
            <InfoCircleOutlined style={{ marginLeft: 8 }} />
          </Tooltip>
        </span>
      }
    >
      <div style={{ marginBottom: 16 }}>
        {tasks.map((task, index) => (
          <div key={index} style={{ position: 'relative', marginBottom: 16, border: '1px solid #f0f0f0', padding: 16, borderRadius: 6 }}>
            <Row gutter={16}>
              <Col span={24}>
                <div style={{ marginBottom: 8 }}>
                  <Text strong>Task {index + 1}</Text>
                  {tasks.length > 1 && (
                    <Button 
                      type="text" 
                      danger 
                      icon={<CloseOutlined />}
                      onClick={() => removeTask(index)}
                      style={{ float: 'right' }}
                      size="small"
                    />
                  )}
                </div>
              </Col>
              <Col span={24}>
                <Input
                  placeholder="Enter task title"
                  value={task.title}
                  onChange={(e) => updateTask(index, 'title', e.target.value)}
                  style={{ marginBottom: 8 }}
                />
              </Col>
              <Col span={24}>
                <TextArea
                  rows={2}
                  placeholder="Enter task description"
                  value={task.description}
                  onChange={(e) => updateTask(index, 'description', e.target.value)}
                  style={{ marginBottom: 8 }}
                />
              </Col>
              <Col span={24}>
                <DatePicker 
                  placeholder="Select due date (optional)"
                  style={{ width: '100%' }}
                  showTime 
                  format="YYYY-MM-DD HH:mm"
                  value={task.dueDate}
                  onChange={(date) => updateTask(index, 'dueDate', date)}
                />
              </Col>
            </Row>
          </div>
        ))}
        
        <Button 
          type="dashed" 
          onClick={addTask} 
          block 
          icon={<PlusOutlined />}
        >
          Add Task
        </Button>
      </div>
      
      <Alert
        message="At least one task with a title is required"
        type="info"
        style={{ marginTop: 16 }}
      />
    </Card>
  );

  // Participants tab content
  const renderParticipantsTab = () => (
    <Card 
      bordered={false} 
      title={
        <span>
          Document Access & Participants
          <Tooltip title="Manage who can access this document and their permission levels">
            <InfoCircleOutlined style={{ marginLeft: 8 }} />
          </Tooltip>
        </span>
      }
    >
      <div style={{ marginBottom: 16 }}>
        <p><strong>Creator:</strong></p>
        <Tag color={roleColors.author}>
          {user.email} (Author)
        </Tag>
      </div>

      <Divider />

      <div style={{ marginBottom: 16 }}>
        <Text strong>Add Team Members</Text>
        <Select
          style={{ width: '100%', marginTop: 8 }}
          placeholder="Select team members by email"
          value={null}
          onChange={addParticipant}
          optionLabelProp="label"
        >
          {selectableUsers
            .filter(user => !participants.some(p => p.userId === user.id))
            .map(user => (
              <Option 
                key={user.id} 
                value={user.id}
                label={user.email}
              >
                <div>
                  <div>{user.email}</div>
                  {user.first_name && user.last_name && <div style={{ fontSize: 'smaller', color: '#666' }}>{user.first_name} {user.last_name}</div>}
                </div>
              </Option>
            ))
          }
        </Select>
      </div>

      {participants.length > 0 && (
        <div>
          <Text strong>Selected Participants</Text>
          <div style={{ marginTop: 8 }}>
            {participants.map(participant => {
              const user = users.find(u => u.id === participant.userId);
              return (
                <Row 
                  key={participant.userId} 
                  gutter={16} 
                  align="middle" 
                  style={{ marginBottom: 8, padding: 8, backgroundColor: '#fafafa', borderRadius: 4 }}
                >
                  <Col flex="auto">
                    <Tag>{user?.email}</Tag>
                  </Col>
                  <Col>
                    <Select 
                      value={participant.role} 
                      onChange={(role) => updateParticipantRole(participant.userId, role)}
                      style={{ width: 120 }}
                    >
                      <Option value="editor">Editor</Option>
                      <Option value="commenter">Commenter</Option>
                      <Option value="viewer">Viewer</Option>
                    </Select>
                  </Col>
                  <Col>
                    <Button 
                      type="text" 
                      danger 
                      onClick={() => removeParticipant(participant.userId)}
                      size="small"
                    >
                      Remove
                    </Button>
                  </Col>
                </Row>
              );
            })}
          </div>
        </div>
      )}

      <Alert
        message="Participants are optional. You can add team members later if needed."
        type="info"
        style={{ marginTop: 16 }}
      />
    </Card>
  );

  // Content tab content
  const renderContentTab = () => (
    <Card 
      bordered={false} 
      title={
        <span>
          Document Content 
          <Tooltip 
            title="Configure the document content structure and default values."
          >
            <InfoCircleOutlined style={{ marginLeft: 8 }} />
          </Tooltip>
        </span>
      }
    >            
      <div style={{ textAlign: 'center', padding: '40px' }}>
        <TemplateEditor 
          user={user}
          onContentChange={setContentData}
        />
      </div>
    </Card>
  );

  // Settings tab content
  const renderSettingsTab = () => (
    <Card 
      bordered={false} 
      title={
        <span>
          Document Settings
          <Tooltip title="Configure additional settings for this document">
            <InfoCircleOutlined style={{ marginLeft: 8 }} />
          </Tooltip>
        </span>
      }
    >
      <Form.Item
        name="priority"
        label="Priority Level"
      >
        <Select placeholder="Select priority level (optional)">
          <Option value="low">Low</Option>
          <Option value="medium">Medium</Option>
          <Option value="high">High</Option>
          <Option value="urgent">Urgent</Option>
        </Select>
      </Form.Item>

      <Form.Item
        name="category"
        label="Category"
      >
        <Select placeholder="Select category (optional)">
          <Option value="report">Report</Option>
          <Option value="proposal">Proposal</Option>
          <Option value="meeting">Meeting Minutes</Option>
          <Option value="policy">Policy</Option>
          <Option value="other">Other</Option>
        </Select>
      </Form.Item>

      <Form.Item
        name="tags"
        label="Tags"
      >
        <Select
          mode="tags"
          placeholder="Add tags (optional)"
          style={{ width: '100%' }}
        />
      </Form.Item>

      <Form.Item
        name="description"
        label="Description"
      >
        <TextArea 
          rows={4} 
          placeholder="Enter document description (optional)"
        />
      </Form.Item>

      <Alert
        message="All settings in this section are optional and can be modified later."
        type="info"
      />
    </Card>
  );

  // Review tab content
  const renderReviewTab = () => (
    <Card 
      bordered={false} 
      title={
        <span>
          Review Document Configuration
          <Tooltip title="Please review your document settings before creating it">
            <InfoCircleOutlined style={{ marginLeft: 8 }} />
          </Tooltip>
        </span>
      }
    >
      <Row gutter={[16, 16]}>
        <Col span={24}>
          <Card size="small" title="Basic Information">
            <Form.Item noStyle shouldUpdate>
              {({ getFieldValue }) => (
                <>
                  <p><strong>Title:</strong> {getFieldValue('title') || 'Not specified'}</p>
                  <p><strong>Template:</strong> {
                    getFieldValue('templateId') 
                      ? availableTemplates.find(t => t.id === getFieldValue('templateId'))?.name || 'Template not found'
                      : 'No template selected'
                  }</p>
                </>
              )}
            </Form.Item>
          </Card>
        </Col>
        
        <Col span={24}>
          <Card size="small" title="Tasks">
            {tasks.filter(task => task.title && task.title.trim() !== '').length > 0 ? (
              <div>
                {tasks
                  .filter(task => task.title && task.title.trim() !== '')
                  .map((task, index) => (
                    <div key={index} style={{ marginBottom: 8, padding: 8, backgroundColor: '#fafafa', borderRadius: 4 }}>
                      <p><strong>{task.title}</strong></p>
                      {task.description && <p style={{ margin: 0, color: '#666' }}>{task.description}</p>}
                      {task.dueDate && (
                        <p style={{ margin: 0, color: '#666', fontSize: '12px' }}>
                          <strong>Due:</strong> {task.dueDate.format('YYYY-MM-DD HH:mm')}
                        </p>
                      )}
                    </div>
                  ))
                }
              </div>
            ) : (
              <Text type="secondary">No valid tasks defined</Text>
            )}
          </Card>
        </Col>
        
        <Col span={24}>
          <Card size="small" title="Participants">
            <div style={{ marginBottom: 8 }}>
              <Tag color={roleColors.author}>{user.email} (Author)</Tag>
            </div>
            {participants.length > 0 ? (
              participants.map(participant => {
                const user = users.find(u => u.id === participant.userId);
                return (
                  <Tag key={participant.userId} color={roleColors[participant.role]}>
                    {user?.email} ({participant.role})
                  </Tag>
                );
              })
            ) : (
              <Text type="secondary">No additional participants</Text>
            )}
          </Card>
        </Col>

        {/* <Col span={24}>
          <Card size="small" title="Settings">
            <Form.Item noStyle shouldUpdate>
              {({ getFieldValue }) => (
                <>
                  <p><strong>Priority:</strong> {getFieldValue('priority') || 'Not specified'}</p>
                  <p><strong>Category:</strong> {getFieldValue('category') || 'Not specified'}</p>
                  <p><strong>Tags:</strong> {
                    getFieldValue('tags') && getFieldValue('tags').length > 0
                      ? getFieldValue('tags').map(tag => <Tag key={tag}>{tag}</Tag>)
                      : 'No tags'
                  }</p>
                  <p><strong>Description:</strong> {getFieldValue('description') || 'No description provided'}</p>
                </>
              )}
            </Form.Item>
          </Card>
        </Col> */}
      </Row>
      
      <div style={{ marginTop: 24, textAlign: 'right' }}>
        <Button 
          type="primary" 
          icon={<SaveOutlined />}
          onClick={handleSubmit}
          size="large"
        >
          Create Document
        </Button>
      </div>
    </Card>
  );

  return (
    <div className="create-template-tabs">
      <Row gutter={[24, 24]}>
        <Col span={24}>
          <Card bordered={false}>
            <Title level={3}>
              <FileTextOutlined /> Create New Document
            </Title>
            <Text type="secondary">
              {/* Create a new template that serves as the backbone for documents.
              Templates help maintain consistency and define approval workflows. */}
            </Text>
          </Card>
        </Col>
        
        <Col span={24}>
      {renderTabNavButtons()}
      
      <Form
        form={form}
        layout="vertical"
        preserve={false}
      >
        <Tabs
          activeKey={activeTab}
          onChange={handleTabChange}
          type="card"
          items={[
            {
              key: "basicInfo",
              label: (
                <Badge dot status={getTabStatusColor("basicInfo")} offset={[5, 0]}>
                  <FileTextTwoTone /> Basic Info
                </Badge>
              ),
              children: renderBasicInfoTab()
            },
            {
              key: "tasks",
              label: (
                <Badge dot status={getTabStatusColor("tasks")} offset={[5, 0]}>
                  <EditOutlined /> Tasks
                </Badge>
              ),
              children: renderTasksTab()
            },
            {
              key: "participants",
              label: (
                <Badge dot status={getTabStatusColor("participants")} offset={[5, 0]}>
                  <TeamOutlinedTwo /> Participants
                </Badge>
              ),
              children: renderParticipantsTab()
            },
            {
              key: "content",
              label: (
                <Badge dot status={getTabStatusColor("content")} offset={[5, 0]}>
                  <EditOutlined /> Content
                </Badge>
              ),
              children: renderContentTab()
            },
            /* {
              key: "settings",
              label: (
                <Badge dot status={getTabStatusColor("settings")} offset={[5, 0]}>
                  <SettingOutlined /> Settings
                </Badge>
              ),
              children: renderSettingsTab()
            }, */
            {
              key: "review",
              label: (
                <Badge dot status={getTabStatusColor("review")} offset={[5, 0]}>
                  <FileSearchOutlined /> Review
                </Badge>
              ),
              children: renderReviewTab()
            }
          ]}
        />
          </Form>
        </Col>
      </Row>
    </div>
  );
};

export default CreateDocument;