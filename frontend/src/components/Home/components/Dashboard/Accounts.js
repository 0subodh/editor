import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { successAlert, errorAlert, confirmAlert, toastAlert } from '../../../../utils/alerts';
import { 
  Card, 
  Table,
  Avatar, 
  Tag, 
  Button, 
  Typography, 
  Input, 
  Space,
  Modal,
  Form,
  Select,
  Divider,
  Badge,
  Tabs,
  Tooltip,
  message,
  Switch,
  List,
  notification,
  DatePicker,
  Radio
} from 'antd';
import { 
  StopOutlined,
  PlusOutlined, 
  SearchOutlined, 
  UserOutlined,
  EditOutlined,
  SendOutlined,
  DeleteOutlined,
  LockOutlined,
  TeamOutlined,
  MailOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  UsergroupAddOutlined,
  BellOutlined,
  CalendarOutlined,
  EyeInvisibleOutlined,
  ImportOutlined,
  EyeOutlined,
  PlusCircleOutlined,
  BarsOutlined,
  AppstoreOutlined
} from '@ant-design/icons';
import moment from 'moment';

const { Text, Title, Paragraph } = Typography;
const { Search } = Input;
const { Option } = Select;
const { TabPane } = Tabs;
const { TextArea } = Input;

const Accounts = ({requirePasswordConfirmation, users, invitedUsers, user, fetchUserData, departments, getConsistentColor }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [isInviteModalVisible, setIsInviteModalVisible] = useState(false);
  const [isDepartmentModalVisible, setIsDepartmentModalVisible] = useState(false);
  const [isEditDepartmentModalVisible, setIsEditDepartmentModalVisible] = useState(false);
  const [isMultipleInviteModalVisible, setIsMultipleInviteModalVisible] = useState(false);
  const [isNotificationSettingsVisible, setIsNotificationSettingsVisible] = useState(false);
  const [activeTab, setActiveTab] = useState(localStorage.getItem('accountsActiveTab') || '1');
  const [form] = Form.useForm();
  const [inviteForm] = Form.useForm();
  const [templateApprovers, setTemplateApprovers] = useState([]);
  const [departmentForm] = Form.useForm();
  const [renameDepartmentForm] = Form.useForm();
  const [multipleInviteForm] = Form.useForm();
  const [notificationSettingsForm] = Form.useForm();
  const [editMode, setEditMode] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [currentDepartment, setCurrentDepartment] = useState(null);
  const [hasProjectManager, setHasProjectManager] = useState(false);
  const [filterDepartment, setFilterDepartment] = useState('all');
  const [filterStatus, setFilterStatus] = useState('active');
  const [filterDeptStatus, setFilterDeptStatus] = useState('active');
  const [userViewMode, setUserViewMode] = useState('table'); // 'list' or 'table'
  const [pendingInvites, setPendingInvites] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [viewableUsers, setViewableUsers] = useState([]);
  const [viewableDepartments, setViewableDepartments] = useState([]);
  const [notificationSettings, setNotificationSettings] = useState({
    approvalNotifications: true,
    inviteNotifications: true,
    departmentChangeNotifications: true,
    userStatusNotifications: true
  });

  // Check if there's already a project manager when users change
  useEffect(() => {
    const pmExists = users.some(u => u.role === 'project_manager' && u.status !== 'inactive');
    setHasProjectManager(pmExists);
  }, [users]);

  useEffect(() => {
    if(invitedUsers) {
      const invites = invitedUsers.filter(user => user.status === 'invited');
      const approvals = invitedUsers.filter(user => user.status === 'pending');
      setPendingInvites(invites);
      setPendingApprovals(approvals);
    }
  }, [invitedUsers]);

  // Update viewable users based on filters
  useEffect(() => {
    let filtered = users.filter(user => {
      const matchesSearch = `${user.first_name} ${user.last_name}`.toLowerCase().includes(searchQuery.toLowerCase()) ||
        user.email.toLowerCase().includes(searchQuery.toLowerCase());
      
      const matchesDepartment = filterDepartment === 'all' || user.department === filterDepartment;
      
      const matchesStatus = filterStatus === 'all' || user.status === filterStatus;
      
      return matchesSearch && matchesDepartment && matchesStatus;
    });
    
    setViewableUsers(filtered);
  }, [users, searchQuery, filterDepartment, filterStatus]);

  // Update viewable users based on filters
  useEffect(() => {
    let filtered = departments.filter(dept => {

      const matchesStatus = filterDeptStatus === 'all' || dept.status === filterDeptStatus;
      
      return matchesStatus;
    });
    
    setViewableDepartments(filtered);
  }, [departments, filterDeptStatus]);

// Update template approvers list
useEffect(() => {
  const approvers = users.filter(user => user.template_approver === 'yes' && user.status === 'active');
  setTemplateApprovers(approvers);
}, [users]);

  // Group users by department for table view
  const getUsersByDepartment = () => {
    const departmentGroups = {};
    
    viewableUsers.forEach(member => {
      const dept = member.department || 'Unassigned';
      if (!departmentGroups[dept]) {
        departmentGroups[dept] = [];
      }
      departmentGroups[dept].push(member);
    });
    
    return departmentGroups;
  };

  // Handle member form submission
  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      
      // Check if trying to add a new project manager when one already exists
      if (!editMode && values.role === 'project_manager' && hasProjectManager) {
        errorAlert('Role Conflict', 'There can only be one Project Manager in the team');
        return;
      }

      const payload = {
        firstName: values.first_name,
        lastName: values.last_name,
        email: values.email,
        password: values.password,
        role: values.role || null,
        department: values.department || null,
        status: values.status || 'active',
        template_approver: values.template_approver || 'no'
      };
        
      const actualSubmit = async () => {
        try {
          if (editMode) {
            await axios.put(`/api/edit_org_member/${currentUser.id}`, payload);
            
            successAlert('Update Successful', `${values.first_name} ${values.last_name}'s profile has been updated`);
            fetchUserData();
          } else {
            await axios.post(`/api/add_org_member/${user.orgId}`, payload);
            
            successAlert('Success!', `${values.first_name} ${values.last_name} has been added to the organization`);
            fetchUserData();
          }
          
          setIsModalVisible(false);
          form.resetFields();
        } catch (error) {
          console.error('Operation failed:', error);
          errorAlert('Operation Failed', error.response?.data?.error || 'An unexpected error occurred');
        }
      };
      
      requirePasswordConfirmation(actualSubmit);
    } catch (error) {
      console.error('Validation failed:', error);
      errorAlert('Validation Error', error.response?.data?.error || 'Please check the form inputs');
    }
  };

  // Handle department creation
  const handleDepartmentSubmit = async () => {
    try {
      const values = await departmentForm.validateFields();
      
      const createDepartment = async () => {
        try {
          await axios.post(`/api/add_department/${user.orgId}`, { 
            name: values.departmentName,
            manager: values.departmentManager,
          });

          successAlert('Department Created', `Department "${values.departmentName}" created successfully`);
          fetchUserData();
          
          setIsDepartmentModalVisible(false);
          departmentForm.resetFields();
        } catch (error) {
          console.error('Failed to create department:', error);
          errorAlert('Department Creation Failed', error.response?.data?.error || 'Failed to create department');
        }
      };
      
      requirePasswordConfirmation(createDepartment);
    } catch (error) {
      console.error('Validation failed:', error);
      errorAlert('Validation Error', 'Please check the department form inputs');
    }
  };

  // Toggle user status with password confirmation
  const handleToggleUserStatus = (member) => {
    confirmAlert(
      member.status === 'active' ? 'Deactivate User' : 'Activate User',
      `Are you sure you want to ${member.status === 'active' ? 'deactivate' : 'activate'} ${member.first_name} ${member.last_name}?`,
      'Yes, proceed',
      'Cancel'
    ).then((result) => {
      if (result.isConfirmed) {
        const toggleStatus = async () => {
          try {
            const newStatus = member.status === 'active' ? 'deactivated' : 'active';
            
            const payload = {
              firstName: member.first_name,
              lastName: member.last_name,
              email: member.email,
              password: member.password,
              role: member.role,
              department: member.department,
              status: newStatus,
              template_approver: member.template_approver
            };
              
            await axios.put(`/api/edit_org_member/${member.id}`, payload);

            successAlert(`User ${newStatus === 'active' ? 'Activated' : 'Deactivated'}`, 
              `${member.first_name} ${member.last_name} has been ${newStatus === 'active' ? 'activated' : 'deactivated'} successfully`);
            fetchUserData();
            
          } catch (error) {
            console.error('Failed to update user status:', error);
            errorAlert('Status Update Failed', error.response?.data?.error || 'Failed to update user status');
          }
        };
        
        requirePasswordConfirmation(toggleStatus);
      }
    });
  };

  // Remove user with password confirmation
  const handleRemoveUser = (member) => {
    confirmAlert(
      'Remove User', 
      `Are you sure you want to remove ${member.first_name} ${member.last_name} from the organization? This action cannot be undone.`,
      'Yes, remove user',
      'Cancel',
      { 
        confirmButtonColor: '#d33',
        icon: 'warning'
      }
    ).then((result) => {
      if (result.isConfirmed) {
        const removeUser = async () => {
          try {
            await axios.delete(`/api/del_org_member/${member.id}`);
         
            successAlert('User Removed', `${member.first_name} ${member.last_name} has been removed from the organization`);
            fetchUserData();
            
          } catch (error) {
            console.error('Failed to remove team member:', error);
            errorAlert('Removal Failed', error.response?.data?.error || 'Failed to remove team member');
          }
        };
        
        requirePasswordConfirmation(removeUser);
      }
    });
  };

  // Toggle template approver status
  const handleToggleTemplateApprover = (member) => {
    confirmAlert(
      member.template_approver === 'yes' ? 'Remove Template Approver' : 'Assign as Template Approver',
      `Are you sure you want to ${member.template_approver === 'yes' ? 'remove' : 'assign'} ${member.first_name} ${member.last_name} ${member.template_approver === 'yes' ? 'from' : 'as'} template approver?`,
      'Yes, proceed',
      'Cancel'
    ).then((result) => {
      if (result.isConfirmed) {
        const toggleTemplateApprover = async () => {
          try {
            const newStatus = member.template_approver === 'yes' ? 'no' : 'yes';
            
            const payload = {
              firstName: member.first_name,
              lastName: member.last_name,
              email: member.email,
              password: member.password,
              role: member.role,
              department: member.department,
              status: member.status,
              template_approver: newStatus
            };
              
            await axios.put(`/api/edit_org_member/${member.id}`, payload);

            successAlert(`Template Approver ${newStatus === 'yes' ? 'Assigned' : 'Removed'}`, 
              `${member.first_name} ${member.last_name} has been ${newStatus === 'yes' ? 'assigned as' : 'removed from'} template approver successfully`);
            fetchUserData();
            
          } catch (error) {
            console.error('Failed to update template approver status:', error);
            errorAlert('Status Update Failed', error.response?.data?.error || 'Failed to update template approver status');
          }
        };
        
        requirePasswordConfirmation(toggleTemplateApprover);
      }
    });
  };

  // Handle rename department submission
  const handleEditDepartmentSubmit = async () => {
    try {
      const values = await renameDepartmentForm.validateFields();
      
      const updateDepartment = async () => {
        try {
          await axios.put(`/api/edit_department/${currentDepartment.id}`, {
            name: values.newDepartmentName,
            manager: values.departmentManager,
            status: currentDepartment.status,
            orgId: currentDepartment.organization_id
          });
          
          successAlert('Department Updated', `Department "${currentDepartment.name}" has been renamed to "${values.newDepartmentName}"`);
          fetchUserData();
                  
          setIsEditDepartmentModalVisible(false);
          renameDepartmentForm.resetFields();
        } catch (error) {
          console.error('Failed to rename department:', error);
          errorAlert('Update Failed', error.response?.data?.error || 'Failed to rename department');
        }
      };
      
      requirePasswordConfirmation(updateDepartment);
    } catch (error) {
      console.error('Validation failed:', error);
      errorAlert('Validation Error', 'Please check the form inputs');
    }
  };

  // Change department status (active/inactive)
  const handleToggleDepartmentStatus = async (department) => {
    const newStatus = department.status === 'active' ? 'inactive' : 'active';
    
    confirmAlert(
      newStatus === 'active' ? 'Activate Department' : 'Deactivate Department',
      `Are you sure you want to ${newStatus === 'active' ? 'activate' : 'deactivate'} the "${department.name}" department?`,
      'Yes, proceed',
      'Cancel'
    ).then((result) => {
      if (result.isConfirmed) {
        const toggleDepartmentStatus = async () => {
          try {
            await axios.put(`/api/edit_department/${department.id}`, {
              name: department.name,
              description: department.description,
              status: newStatus,
              orgId: department.organization_id
            });
            
            successAlert(`Department ${newStatus === 'active' ? 'Activated' : 'Deactivated'}`, 
              `Department "${department.name}" has been ${newStatus === 'active' ? 'activated' : 'deactivated'}`);
            fetchUserData();
            
          } catch (error) {
            console.error('Failed to update department status:', error);
            errorAlert('Status Update Failed', error.response?.data?.error || 'Failed to update department status');
          }
        };
        
        requirePasswordConfirmation(toggleDepartmentStatus);
      }
    });
  };

  // Handle invite form submission
  const handleInviteSubmit = async () => {
    try {
      const values = await inviteForm.validateFields();
      
    const inviteUser = async () => {
      try {

      // Check if trying to invite a new project manager when one already exists
      if (values.role === 'project_manager' && hasProjectManager) {
        errorAlert('There can only be one Project Manager in the team');
        return;
      }

      const payload = {
        email: values.email,
        role: values.role || null,
        department: values.department || null,
        message: values.message || null
      };
      
      const response = await axios.post(`/api/invite_org_member/${user.orgId}`, payload);
      
      console.log('Invitation Link:', response.data.link); // Log response
      
      setIsInviteModalVisible(false);
      inviteForm.resetFields();
      
      successAlert('Invitation Sent', `An invitation has been sent to ${values.email}.`);
      fetchUserData();
    } catch (error) {
      console.error('Failed to send invitation:', error);
      errorAlert('Invitation Failed', error.response?.data?.error || 'Failed to send invitation');
    }
  }
    requirePasswordConfirmation(inviteUser);
  } catch (error) {
    console.error('Validation failed:', error);
    errorAlert('Validation Error', 'Please check the form inputs');
  }
  };

  // Handle multiple invites submission
  const handleMultipleInviteSubmit = async () => {
    try {
      const values = await multipleInviteForm.validateFields();
      
    const multipleInviteUsers = async () => {
      try {

      // Parse emails from the textarea
      const emails = values.emails.split(/[\s,;]+/).filter(email => email.trim() !== '');
      
      if (emails.length === 0) {
        errorAlert('Please enter at least one valid email address');
        return;
      }
      
      // Check if trying to invite a new project manager when one already exists
      if (values.role === 'project_manager' && hasProjectManager) {
        errorAlert('There can only be one Project Manager in the team');
        return;
      }
      
      const payload = {
        emails: emails,
        role: values.role,
        department: values.department,
        message: values.message
      };
      
      await axios.post(`/api/invite_multiple_org_members/${user.orgId}`, payload);
            
      setIsMultipleInviteModalVisible(false);
      multipleInviteForm.resetFields();
      
      successAlert(`${emails.length} invitations have been sent successfully`);
      fetchUserData();
    } catch (error) {
      console.error('Failed to send multiple invitations:', error);
      errorAlert(error.response?.data?.error || 'Failed to send invitations');
    }
  }
    requirePasswordConfirmation(multipleInviteUsers);
  } catch (error) {
    console.error('Validation failed:', error);
    errorAlert('Validation Error', 'Please check the form inputs');
  }
  };

  // Handle notification settings submission
  const handleNotificationSettingsSubmit = async () => {
    try {
      const values = await notificationSettingsForm.validateFields();
      
      setNotificationSettings({
        approvalNotifications: values.approvalNotifications,
        inviteNotifications: values.inviteNotifications,
        departmentChangeNotifications: values.departmentChangeNotifications,
        userStatusNotifications: values.userStatusNotifications
      });
      
      await axios.post(`/api/update_notification_settings/${user.id}`, values);
      
      successAlert('Notification settings updated successfully');
      setIsNotificationSettingsVisible(false);
    } catch (error) {
      console.error('Failed to update notification settings:', error);
      errorAlert('Failed to update notification settings');
    }
  };

  // Open user edit modal
  const handleEdit = (member) => {
    setCurrentUser(member);
    setEditMode(true);
    form.setFieldsValue({
      first_name: `${member.first_name}`,
      last_name: `${member.last_name}`,
      email: member.email,
      role: member.role,
      department: member.department,
      status: member.status,
      template_approver: member.template_approver
    });
    setIsModalVisible(true);
  };

  // Open rename department modal
  const handleEditDepartment = (department) => {
    setCurrentDepartment(department);
    renameDepartmentForm.setFieldsValue({
      newDepartmentName: department.name,
      departmentManager: department.description || ''
    });
    setIsEditDepartmentModalVisible(true);
  };

  // Resend invitation
  const handleResendInvite = async (invitedUser) => {
  confirmAlert(
    'Resend Invitation',
    `Are you sure you want to resend the invitation to ${invitedUser.email}?`,
    'Yes, proceed',
    'Cancel'
  ).then((result) => {
    if (result.isConfirmed) {

    const resendInvite = async () => {
    try {
      await axios.post(`/api/resend_invite/${invitedUser.id}`);
      
      successAlert('Invitation Resent', 'Invitation resent successfully');
      fetchUserData();
    } catch (error) {
      console.error('Failed to resend invitation:', error);
      errorAlert('Failed to resend invitation');
    }
      };
      
      requirePasswordConfirmation(resendInvite);
    }
  });
};

  // Cancel invitation
  const handleCancelInvite = async (invitedUser) => {
  confirmAlert(
    'Cancel Invitation',
    `Are you sure you want to cancel the invitation to ${invitedUser.email}?`,
    'Yes, proceed',
    'Cancel'
  ).then((result) => {
    if (result.isConfirmed) {

    const cancelInvite = async () => {
      try {
      await axios.delete(`/api/cancel_invite/${invitedUser.id}`);
      
      // Update local state
      setPendingInvites(pendingInvites.filter(invite => invite.id !== invitedUser.id));
      
      successAlert('Invitation Cancelled', 'The invitation has been cancelled successfully');
      fetchUserData();
    } catch (error) {
      console.error('Failed to cancel invitation:', error);
      errorAlert('Failed to cancel invitation');
    }
      };
      
      requirePasswordConfirmation(cancelInvite);
    }
  });
};


  // Approve invitation
  const handleApproveInvite = async (invitedUser) => {
  confirmAlert(
    'Approve Request',
    `Are you sure you want to approve the request of ${invitedUser.email}?`,
    'Yes, proceed',
    'Cancel'
  ).then((result) => {
    if (result.isConfirmed) {

    const approveInvite = async () => {

    try {
      await axios.post(`/api/approve_invite/${invitedUser.id}`);
      
      // Update local state
      setPendingApprovals(pendingApprovals.filter(invite => invite.id !== invitedUser.id));
      
      successAlert('Request Approved', 'User approved successfully');   
      fetchUserData();
    } catch (error) {
      console.error('Failed to approve user:', error);
      errorAlert('Failed to approve user');
    }
      };
      
      requirePasswordConfirmation(approveInvite);
    }
  });
};

  // Reject invitation
  const handleRejectInvite = async (invitedUser) => {
  confirmAlert(
    'Reject Request',
    `Are you sure you want to reject the request of ${invitedUser.email}?`,
    'Yes, proceed',
    'Cancel'
  ).then((result) => {
    if (result.isConfirmed) {

    const rejectInvite = async () => {

    try {
      await axios.delete(`/api/reject_invite/${invitedUser.id}`);
      
      // Update local state
      setPendingApprovals(pendingApprovals.filter(invite => invite.id !== invitedUser.id));
      
      successAlert('Request Rejected', 'User rejected successfully');
      fetchUserData();
    } catch (error) {
      console.error('Failed to reject user:', error);
      errorAlert('Failed to reject user');
    }
      };
      
      requirePasswordConfirmation(rejectInvite);
    }
  });
};

  // Update localStorage when tab changes
  const handleTabChange = (key) => {
    setActiveTab(key);
    localStorage.setItem('accountsActiveTab', key);
  };

  // Close modal and reset form
  const handleCancel = () => {
    setIsModalVisible(false);
    form.resetFields();
    setEditMode(false);
    setCurrentUser(null);
  };

  // Get role tag color
  const getRoleColor = (role) => {
    const roleColorMap = {
      'admin': 'red',
      'project_manager': 'green',
      'author': 'green',
      'reviewer': 'green',
      'approver': 'green',
      'viewer': 'green',
    };
    
    // Use the predefined color if it exists, otherwise get a consistent color
    return roleColorMap[role] || getConsistentColor(role);
  };

  // Get department tag color
  const getDepartmentColor = (department) => {
    // Use the get consistent color
    return getConsistentColor(department);
  };

  // Get status tag color
  const getStatusColor = (status) => {
    const statusColorMap = {
      'active': 'green',
      'inactive': 'orange',
      'pending': 'blue',
      'invited': 'purple'
    };
    
    return statusColorMap[status] || 'default';
  };

  // Format role name
  const formatRoleName = (role) => {
    switch(role) {
      case 'admin': return 'Administrator';
      case 'author': return 'Author (Engineer)';
      case 'project_manager': return 'Project Manager';
      case 'reviewer': return 'Reviewer';
      case 'approver': return 'Approver';
      case 'viewer': return 'Viewer';
      default: return role;
    }
  };

  // Format user's full name
  const getFullName = (user) => `${user.first_name} ${user.last_name}`;

// Table view for users
const renderUserTableView = () => {
  
  const columns = [
    {
      title: 'Name',
      dataIndex: 'user',
      key: 'user',
      render: (text, record) => (
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <Avatar icon={<UserOutlined />} style={{ marginRight: 12 }} />
          <div>
            <div>              {`${record.first_name} ${record.last_name}`}
              {record.id === user?.id && (
                <Tag color="gold" style={{ marginLeft: 8 }}>You</Tag>
              )}
            </div>
            <div style={{ fontSize: '12px', color: '#8c8c8c' }}>{record.email}</div>
          </div>
        </div>
      ),
    },
    {
      title: 'Role',
      dataIndex: 'role',
      key: 'role',
      render: role => (
        <Tag color={getRoleColor(role)}>
          {formatRoleName(role)}
        </Tag>
      ),
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      render: (_, record) => {
        let color = 'default';
        let text = record.status;
        
        if (record.status === 'active') {
          color = 'success';
          text = 'Active';
        } else if (record.status === 'deactivated') {
          color = 'error'; // Changed from 'warning' to 'error' for better visibility
          text = 'Inactive';
        } else if (record.status === 'pending') {
          color = 'processing';
          text = 'Pending';
        }

        return record.role !== 'admin' ? (
          <Button 
            type="text" 
            onClick={() => handleToggleUserStatus(record)}
          >
            <Badge status={color} text={text} />
          </Button>
        ) : (
          <Badge status={color} text={text} />
        );
      }
    },
    /* {
      title: 'Department',
      dataIndex: 'department',
      key: 'department',
      render: department => (
        department ? (
          <Tag color={getDepartmentColor(department)} icon={<TeamOutlined />}>
            {department}
          </Tag>
        ) : (
          <Text type="secondary">Unassigned</Text>
        )
      ),
    }, */
  ];

if (user?.role === 'admin') {
  columns.push({
      title: 'Action',
      key: 'action',
      render: (_, record) => (
        <Space size="middle">
          <Button type="text" 
            icon={<EditOutlined />} 
            onClick={() => handleEdit(record)}
          />
          {record.role !== 'admin' && (
              <Button 
                type="text" 
                icon={<DeleteOutlined />} 
                danger 
                onClick={() => handleRemoveUser(record)}
              />
          )}
        </Space>
      ),
    });
  }

  return (
    <>
      {/* Department Tables */}
      {Object.entries(getUsersByDepartment()).map(([department, viewableUsers]) => (
        <div key={department} style={{ marginBottom: 24 }}>
          <Divider orientation="left">
            <Space>
              <TeamOutlined />
              <Text strong>{department}</Text>
              <Tag>{viewableUsers.length}</Tag>
            </Space>
          </Divider>
          <Table 
            dataSource={viewableUsers} 
            columns={columns} 
            rowKey="id"
            pagination={false}
          />
        </div>
      ))}
    </>
  );
};

// List view for users - Updated to match table view details
const renderUserListView = () => {
  return (
    <>
          <List
            itemLayout="horizontal"
            dataSource={viewableUsers}
            renderItem={(record) => {
              // Determine status properties
              let statusColor = 'default';
              let statusText = record.status;
              
              if (record.status === 'active') {
                statusColor = 'success';
                statusText = 'Active';
              } else if (record.status === 'deactivated') {
                statusColor = 'warning';
                statusText = 'Inactive';
              }

              return (
                <List.Item
                  actions={user?.role === 'admin' && ([
                    <Button key="edit" 
                      type="text" 
                      icon={<EditOutlined />}
                      onClick={() => handleEdit(record)}
                    />,
                    record.role !== 'admin' && (
                      <Button 
                        type="text" 
                        icon={record.status === 'active' ? <StopOutlined /> : <CheckCircleOutlined />}
                        danger={record.status === 'active'}
                        onClick={() => handleToggleUserStatus(record)}
                      >
                      </Button>
                    ),
                    record.role !== 'admin' && (
                        <Button 
                          type="text" 
                          icon={<DeleteOutlined />} 
                          danger 
                          onClick={() => handleRemoveUser(record)}
                        />
                    )
                  ].filter(Boolean))}
                >
                  <List.Item.Meta
                    avatar={<Avatar icon={<UserOutlined />} />}
                    title={
                      <div style={{ display: 'flex', alignItems: 'center' }}>
                        {`${record.first_name} ${record.last_name}`}
                        {record.id === user?.id && (
                          <Tag color="gold" style={{ marginLeft: 8 }}>You</Tag>
                        )}
                        <Badge 
                          status={statusColor} 
                          text={statusText} 
                          style={{ marginLeft: 8 }}
                        />
                      </div>
                    }
                    description={
                      <div>
                        <div>{record.email}</div>
                        <div style={{ marginTop: 4 }}>
                        <Tag 
                          color={getRoleColor(record.role)} 
                          style={{ marginLeft: 8 }}
                        >
                          {formatRoleName(record.role)}
                        </Tag>
                          <Tag color={getDepartmentColor(record.department)} icon={<TeamOutlined />}>
                            {record.department || 'Unassigned'}
                          </Tag>
                        </div>
                      </div>
                    }
                  />
                </List.Item>
              );
            }}
          />
    </>
  );
};

  // Pending invites table columns
  const inviteColumns = [
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
    },
    {
      title: 'Role',
      dataIndex: 'role',
      key: 'role',
      render: role => (
        <Tag color={getRoleColor(role)}>
          {formatRoleName(role)}
        </Tag>
      ),
    },
    {
      title: 'Department',
      dataIndex: 'department',
      key: 'department',
      render: department => (
        department ? (
          <Tag color={getDepartmentColor(department)} icon={<TeamOutlined />}>
            {department}
          </Tag>
        ) : (
          <Text type="secondary">Unassigned</Text>
        )
      ),
    },
    {
      title: 'Invited On',
      dataIndex: 'created_at',
      key: 'created_at',
      render: date => moment(date).format('MMM DD, YYYY'),
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_, record) => (
        <Space>
          <Button 
            type="text" 
            icon={<SendOutlined />} 
            style={{ color: 'green' }}
            onClick={() => handleResendInvite(record)}
          >
            Resend
          </Button>
            <Button 
              type="text" 
              icon={<CloseCircleOutlined />} 
              danger
              onClick={() => handleCancelInvite(record)}
            >
              Cancel
            </Button>
        </Space>
      ),
    },
  ];

  // Account Approval table columns
  const approvalColumns = [
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      render: (_, record) => (
        record.first_name && record.last_name ? 
        `${record.first_name} ${record.last_name}` : 
        <Text type="secondary">Not provided</Text>
      ),
    },
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
    },
    {
      title: 'Role',
      dataIndex: 'role',
      key: 'role',
      render: role => (
        <Tag color={getRoleColor(role)}>
          {formatRoleName(role)}
        </Tag>
      ),
    },
    {
      title: 'Department',
      dataIndex: 'department',
      key: 'department',
      render: department => (
        department ? (
          <Tag color={getDepartmentColor(department)} icon={<TeamOutlined />}>
            {department}
          </Tag>
        ) : (
          <Text type="secondary">Unassigned</Text>
        )
      ),
    },
    {
      title: 'Joined On',
      dataIndex: 'created_at',
      key: 'created_at',
      render: date => moment(date).format('MMM DD, YYYY'),
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_, record) => (
        <Space>
          <Button 
            type="text" 
            icon={<CheckCircleOutlined />} 
            style={{ color: 'green' }}
            onClick={() => handleApproveInvite(record)}
          >
            Approve
          </Button>
          <Button 
            type="text" 
            icon={<CloseCircleOutlined />} 
            danger
            onClick={() => handleRejectInvite(record)}
          >
            Reject
          </Button>
        </Space>
      ),
    },
  ];

  // Department table columns
  const departmentColumns = [
    {
      title: 'Department',
      dataIndex: 'name',
      key: 'name',
      render: (_, record) => (
        <Button 
          type="text" 
          onClick={() => handleEditDepartment(record)}
        >
          {record.name}
        </Button>
      ),
    },
    {
      title: 'Manager',
      dataIndex: 'manager',
      key: 'manager',
      render: (_, record) => {
        if (!record.manager) {
          return <Text type="secondary">No Manager</Text>;
        }
        
        const manager = users.find(user => user.id === record.manager);
        return manager ? (
          <Text>{manager.email}</Text>
        ) : (
          <Text type="warning">Manager not found</Text>
        );
      }
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      render: (_, record) => (
        <Button 
          type="text" 
          onClick={() => handleToggleDepartmentStatus(record)}
        >
          <Tag color={getStatusColor(record.status || 'active')}>
            {record.status ? (record.status).charAt(0).toUpperCase() + (record.status).slice(1) : 'Active'}
          </Tag>
        </Button>
      ),
    },
    {
      title: 'Members',
      key: 'members',
      render: (_, record) => {
        const deptMembers = users.filter(u => u.department === record.name);
        return (
          <Text>{deptMembers.length}</Text>
        );
      }
    }
  ];

  // Template Matrix table columns
  const templateMatrixColumns = [
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      render: (_, record) => (
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <Avatar icon={<UserOutlined />} style={{ marginRight: 12 }} />
          <div>
            <div>{`${record.first_name} ${record.last_name}`}
              {record.id === user?.id && (
                <Tag color="gold" style={{ marginLeft: 8 }}>You</Tag>
              )}
            </div>
            <div style={{ fontSize: '12px', color: '#8c8c8c' }}>{record.email}</div>
          </div>
        </div>
      ),
    },
    {
      title: 'Role',
      dataIndex: 'role',
      key: 'role',
      render: role => (
        <Tag color={getRoleColor(role)}>
          {formatRoleName(role)}
        </Tag>
      ),
    },
    {
      title: 'Department',
      dataIndex: 'department',
      key: 'department',
      render: department => (
        department ? (
          <Tag color={getDepartmentColor(department)} icon={<TeamOutlined />}>
            {department}
          </Tag>
        ) : (
          <Text type="secondary">Unassigned</Text>
        )
      ),
    },
    {
      title: 'Template Approver',
      dataIndex: 'template_approver',
      key: 'template_approver',
      render: (approver, record) => (
        <Switch 
          checked={approver === 'yes'} 
          onChange={() => handleToggleTemplateApprover(record)}
          disabled={!user || user.role !== 'admin'}
        />
      ),
    }
  ];

  const renderTemplateMatrix = () => {
    return (
      <>
        <div style={{ marginBottom: 16 }}>
          <Search
            placeholder="Search by name or email"
            allowClear
            style={{ width: 250, marginRight: 16 }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            prefix={<SearchOutlined />}
          />
          <Select
            style={{ width: 180, marginRight: 16 }}
            placeholder="Department"
            value={filterDepartment}
            onChange={setFilterDepartment}
          >
            <Option value="all">All Departments</Option>
            {departments.map(dept => (
              <Option key={dept.id} value={dept.name}>{dept.name}</Option>
            ))}
            <Option value="">Unassigned</Option>
          </Select>
        </div>
        
        <Divider orientation="left">
          <Space>
            <CheckCircleOutlined />
            <Text strong>Template Approvers</Text>
            <Tag>{templateApprovers.length}</Tag>
          </Space>
        </Divider>
        
        <Table 
          dataSource={viewableUsers.filter(u => u.status === 'active')} 
          columns={templateMatrixColumns} 
          rowKey="id"
          pagination={false}
        />
      </>
    );
  };

  return (
    <Card
      title={
        <Space>
          <TeamOutlined />
          <span>Account Management</span>
        </Space>
      }
      extra={
        <Tooltip title="Notification Settings">
        {user?.role === 'admin' && (
          <Button 
            icon={<BellOutlined />} 
            onClick={() => {
              notificationSettingsForm.setFieldsValue(notificationSettings);
              setIsNotificationSettingsVisible(true);
            }}
          />
        )}
        </Tooltip>
      }
    >
        <Tabs activeKey={activeTab} onChange={handleTabChange}>
          <TabPane 
            tab={
              <span>
                <UserOutlined />
              {"  "}
              Users
              </span>
            } 
            key="1"
          >
            <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 16, marginBottom: 16, flexWrap: 'wrap' }}>
                <Search
                  placeholder="Search by name or email"
                  allowClear
                  style={{ width: 250 }}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  prefix={<SearchOutlined />}
                />
                <Select
                  style={{ width: 180 }}
                  placeholder="Department"
                  value={filterDepartment}
                  onChange={setFilterDepartment}
                >
                  <Option value="all">All Departments</Option>
                  {departments.map(dept => (
                    <Option key={dept.id} value={dept.name}>{dept.name}</Option>
                  ))}
                  <Option value="">Unassigned</Option>
                </Select>
                <Select
                  style={{ width: 150 }}
                  placeholder="Status"
                  value={filterStatus}
                  onChange={setFilterStatus}
                >
                  <Option value="all">All Status</Option>
                  <Option value="active">Active</Option>
                  <Option value="deactivated">Inactive</Option>
                </Select>
              </div>

              <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
                <Radio.Group 
                  value={userViewMode} 
                  onChange={e => setUserViewMode(e.target.value)}
                  buttonStyle="solid"
                  optionType="button"
                >
                  <Radio.Button value="list">
                    <BarsOutlined /> List
                  </Radio.Button>
                  <Radio.Button value="table">
                    <AppstoreOutlined /> Table
                  </Radio.Button>
                </Radio.Group>
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>

                {user?.role === 'admin' && (
                  <>
                    <Button 
                      type="primary" 
                      icon={<PlusOutlined />} 
                      onClick={() => { setCurrentUser(null); setEditMode(false); setIsModalVisible(true); }}
                    >
                      Add User
                    </Button>
                    <Button 
                      icon={<SendOutlined />} 
                      onClick={() => setIsInviteModalVisible(true)}
                    >
                      Invite
                    </Button>
                    <Button 
                      icon={<UsergroupAddOutlined />} 
                      onClick={() => setIsMultipleInviteModalVisible(true)}
                    >
                      Bulk Invite
                    </Button>
                  </>
                )}
              </div>
            </div>

           {userViewMode === 'list' ? renderUserListView() : renderUserTableView()}

        </TabPane>

        {user?.role === 'admin' && (
          <TabPane 
            tab={
              <>
              <span>
                <UsergroupAddOutlined />
                {"  "}
                Pending Invites
              </span>
              <span>
                {pendingInvites.length > 0 && (
                  <Badge count={pendingInvites.length} style={{ marginLeft: 8 }} />
                )}
              </span>
              </>
            } 
            key="2"
          >
            <Table 
              columns={inviteColumns}
              dataSource={pendingInvites}
              rowKey="id"
              pagination={false}
            />
          </TabPane>
        )}

        {user?.role === 'admin' && (
          <TabPane 
            tab={
              <>
              <span>
                <UsergroupAddOutlined />
                {"  "}
                Account Approval
              </span>
              <span>
                {pendingApprovals.length > 0 && (
                  <Badge count={pendingApprovals.length} style={{ marginLeft: 8 }} />
                )}
              </span>
              </>
            } 
            key="3"
          >
            <Table 
              columns={approvalColumns}
              dataSource={pendingApprovals}
              rowKey="id"
              pagination={false}
            />
          </TabPane>
        )}

        {user?.role === 'admin' && (
          <TabPane 
            tab={
              <>
              <span>
                <TeamOutlined />
                {"  "}
                Departments
              </span>
              </>
            } 
            key="4"
          >
              <div style={{ marginBottom: 16, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Select
                  style={{ width: 150 }}
                  placeholder="Status"
                  value={filterDeptStatus}
                  onChange={setFilterDeptStatus}
                >
                  <Option value="all">All Status</Option>
                  <Option value="active">Active</Option>
                  <Option value="inactive">Inactive</Option>
                </Select>

                <Button 
                  type="primary" 
                  icon={<PlusCircleOutlined />} 
                  onClick={() => setIsDepartmentModalVisible(true)}
                >
                  New Department
                </Button>
              </div>

            <Table 
              columns={departmentColumns}
              dataSource={viewableDepartments}
              rowKey="id"
              pagination={false}
            />
          </TabPane>
        )}

        {user?.role === 'admin' && (
          <TabPane 
            tab={
              <>
              <span>
                <CheckCircleOutlined />
                {"  "}
                Template Matrix
              </span>
              </>
            } 
            key="5"
          >
            {renderTemplateMatrix()}
          </TabPane>
        )}
      </Tabs>

      {/* User Add/Edit Modal */}
      <Modal
        title={editMode ? 'Edit User' : 'Add New User'}
        visible={isModalVisible}
        onOk={handleSubmit}
        onCancel={handleCancel}
        footer={[
          <Button key="back" onClick={handleCancel}>
            Cancel
          </Button>,
          <Button key="submit" type="primary" onClick={handleSubmit}>
            {editMode ? 'Update' : 'Add'}
          </Button>,
        ]}
      >
        <Form
          form={form}
          layout="vertical"
          name="user_form"
        >
          <Form.Item
            name="first_name"
            label="First Name"
            rules={[{ required: true, message: 'Please input the first name!' }]}
          >
            <Input prefix={<UserOutlined />} placeholder="First Name" />
          </Form.Item>
          <Form.Item
            name="last_name"
            label="Last Name"
            rules={[{ required: true, message: 'Please input the last name!' }]}
          >
            <Input prefix={<UserOutlined />} placeholder="Last Name" />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { required: true, message: 'Please input the email!' },
              { type: 'email', message: 'Please enter a valid email!' }
            ]}
          >
            <Input prefix={<MailOutlined />} placeholder="Email" disabled={editMode} />
          </Form.Item>
          {!editMode && (
            <Form.Item
              name="password"
              label="Password"
              rules={[{ required: true, message: 'Please input the password!' }]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="Password" />
            </Form.Item>
          )}

          {(currentUser?.role === 'admin') && (
          <Form.Item name="role" hidden>
            <Input type="hidden" />
          </Form.Item>
          )}

          {(currentUser?.role !== 'admin') && (
          <Form.Item
            name="role"
            label="Role"
          >
            <Select placeholder="Select role" allowClear>
              <Option value="project_manager" disabled={hasProjectManager}>Project Manager</Option>
              <Option value="author">Author (Engineer)</Option>
              <Option value="reviewer">Reviewer</Option>
              <Option value="approver">Approver</Option>
              <Option value="viewer">Viewer</Option>
            </Select>
          </Form.Item>
          )}
          <Form.Item
            name="department"
            label="Department"
          >
            <Select placeholder="Select department" allowClear>
              {departments.map(dept => (
                <Option key={dept.id} value={dept.name}>{dept.name}</Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="status" hidden>
            <Input type="hidden" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Invite Modal */}
      <Modal
        title="Invite Team Member"
        visible={isInviteModalVisible}
        onOk={handleInviteSubmit}
        onCancel={() => {
          setIsInviteModalVisible(false);
          inviteForm.resetFields();
        }}
      >
        <Form
          form={inviteForm}
          layout="vertical"
          name="invite_form"
        >
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { required: true, message: 'Please input the email!' },
              { type: 'email', message: 'Please enter a valid email!' }
            ]}
          >
            <Input prefix={<MailOutlined />} placeholder="Email" />
          </Form.Item>
          <Form.Item
            name="role"
            label="Role"
          >
            <Select placeholder="Select role" allowClear>
              <Option value="project_manager" disabled={hasProjectManager}>Project Manager</Option>
              <Option value="author">Author (Engineer)</Option>
              <Option value="reviewer">Reviewer</Option>
              <Option value="approver">Approver</Option>
              <Option value="viewer">Viewer</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="department"
            label="Department"
          >
            <Select placeholder="Select department" allowClear>
              {departments.map(dept => (
                <Option key={dept.id} value={dept.name}>{dept.name}</Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="message"
            label="Custom Message (Optional)"
          >
            <TextArea 
              rows={4} 
              placeholder="Add a personal message to the invitation email" 
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* Multiple Invite Modal */}
      <Modal
        title="Bulk Invite Team Members"
        visible={isMultipleInviteModalVisible}
        onOk={handleMultipleInviteSubmit}
        onCancel={() => {
          setIsMultipleInviteModalVisible(false);
          multipleInviteForm.resetFields();
        }}
        width={600}
      >
        <Form
          form={multipleInviteForm}
          layout="vertical"
          name="multiple_invite_form"
        >
          <Form.Item
            name="emails"
            label="Email Addresses"
            rules={[{ required: true, message: 'Please input at least one email!' }]}
            extra="Enter multiple email addresses separated by commas, spaces, or new lines"
          >
            <TextArea 
              rows={6} 
              placeholder="example1@example.com, example2@example.com, ..." 
            />
          </Form.Item>
          <Form.Item
            name="role"
            label="Role"
          >
            <Select placeholder="Select role">
              <Option value="project_manager" disabled >Project Manager</Option>
              <Option value="author">Author (Engineer)</Option>
              <Option value="reviewer">Reviewer</Option>
              <Option value="approver">Approver</Option>
              <Option value="viewer">Viewer</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="department"
            label="Department"
          >
            <Select placeholder="Select department" allowClear>
              {departments.map(dept => (
                <Option key={dept.id} value={dept.name}>{dept.name}</Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item
            name="message"
            label="Custom Message (Optional)"
          >
            <TextArea 
              rows={4} 
              placeholder="Add a personal message to the invitation emails" 
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* Department Modal */}
      <Modal
        title="Create New Department"
        visible={isDepartmentModalVisible}
        onOk={handleDepartmentSubmit}
        onCancel={() => {
          setIsDepartmentModalVisible(false);
          departmentForm.resetFields();
        }}
      >
        <Form
          form={departmentForm}
          layout="vertical"
          name="department_form"
        >
          <Form.Item
            name="departmentName"
            label="Department Name"
            rules={[{ required: true, message: 'Please input the department name!' }]}
          >
            <Input prefix={<TeamOutlined />} placeholder="Department Name" />
          </Form.Item>
          <Form.Item
            name="departmentManager"
            label="Department Manager"
          >
            <Select
              showSearch
              placeholder="Select a department manager"
              optionFilterProp="label"
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
            >
              {users.filter(u => u.status === 'active').map(user => (
                <Option 
                  key={user.id} 
                  value={user.id}
                  label={`${user.email} (${user.first_name} ${user.last_name})`}
                >
                  {user.email} ({user.first_name} {user.last_name})
                </Option>
              ))}
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Rename Department Modal */}
      <Modal
        title="Edit Department"
        visible={isEditDepartmentModalVisible}
        onOk={handleEditDepartmentSubmit}
        onCancel={() => {
          setIsEditDepartmentModalVisible(false);
          renameDepartmentForm.resetFields();
        }}
      >
        <Form
          form={renameDepartmentForm}
          layout="vertical"
          name="rename_department_form"
        >
          <Form.Item
            name="newDepartmentName"
            label="Department Name"
            rules={[{ required: true, message: 'Please input the department name!' }]}
          >
            <Input prefix={<TeamOutlined />} placeholder="Department Name" />
          </Form.Item>
          <Form.Item
            name="departmentManager"
            label="Department Manager"
          >
            <Select
              showSearch
              placeholder="Select a department manager"
              optionFilterProp="label"
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
            >
              {users.filter(u => u.status === 'active').map(user => (
                <Option 
                  key={user.id} 
                  value={user.id}
                  label={`${user.email} (${user.first_name} ${user.last_name})`}
                >
                  {user.email} ({user.first_name} {user.last_name})
                </Option>
              ))}
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Notification Settings Modal */}
      <Modal
        title="Notification Settings"
        visible={isNotificationSettingsVisible}
        onOk={handleNotificationSettingsSubmit}
        onCancel={() => {
          setIsNotificationSettingsVisible(false);
          notificationSettingsForm.resetFields();
        }}
      >
        <Form
          form={notificationSettingsForm}
          layout="vertical"
          name="notification_settings_form"
          initialValues={notificationSettings}
        >
          <Form.Item
            name="approvalNotifications"
            valuePropName="checked"
            label="User Approval Notifications"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="inviteNotifications"
            valuePropName="checked"
            label="Invitation Notifications"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
};

export default Accounts;