import { PermissionButton, PermissionPopconfirm as Popconfirm } from '../common/PermissionControls';
import { MessPageHeader } from './MessPageDesign';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import Alert from '../common/WorkspaceAlert';
import React, { useState, useEffect, useCallback } from 'react';
import { Table, Button, Tag, Space, Modal, Form, Input, Select, InputNumber } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Plus, Edit2, Trash2, Search, Save } from 'lucide-react';
import { messAPI } from '../../services/api';

const { Option } = Select;
const { TextArea } = Input;

const RecipeManagement = () => {
  const [recipes, setRecipes] = useState([]);
  const [items, setItems] = useState([]);
  const [uoms, setUoms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState(null);
  const [searchText, setSearchText] = useState("");
  const [form] = Form.useForm();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [recipeRes, itemRes, uomRes] = await Promise.all([
        messAPI.getRecipes(),
        messAPI.getItems(),
        messAPI.getUOMs()
      ]);
      setRecipes(recipeRes.data.data || []);
      setItems(itemRes.data.data || []);
      setUoms(uomRes.data.data || []);
    } catch (error) {
      message.error("Failed to sync recipe data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // FIX: Populate ingredients correctly for Form.List
  const handleEdit = (record) => {
    setEditingRecipe(record);
    
    // 1. Get raw ingredients (Sequelize sends them as 'Ingredients')
    const rawList = record.Ingredients || record.ingredients || [];
    
    // 2. Map them to match the structure expected by Form.List name="items"
    const mappedItems = rawList.map(ing => ({
      item_id: ing.item_id,
      quantity_per_serving: ing.quantity_per_serving,
      unit_id: ing.unit_id
    }));

    // 3. Set form fields
    form.setFieldsValue({
      name: record.name,
      description: record.description,
      items: mappedItems 
    });
    
    setModalVisible(true);
  };

  const onFinish = async (values) => {
    try {
      setLoading(true);
      // Construct payload using 'items' key to match your Backend Controller
      const payload = {
        name: values.name,
        description: values.description,
        items: values.items 
      };

      if (editingRecipe) {
        await messAPI.updateRecipe(editingRecipe.id, payload);
        message.success('Recipe updated successfully');
      } else {
        await messAPI.createRecipe(payload);
        message.success('New recipe created successfully');
      }
      setModalVisible(false);
      form.resetFields();
      fetchData();
    } catch (error) {
      message.error(error.response?.data?.message || "Operation failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await messAPI.deleteRecipe(id);
      message.success("Recipe removed");
      fetchData();
    } catch (error) {
      message.error("Delete failed");
    }
  };

  const columns = [
    {
      title: 'Dish name',
      dataIndex: 'name',
      key: 'name',
      render: name => <strong>{name}</strong>,
    },
    {
      title: 'Composition (per serving)',
      key: 'ingredients',
      render: (_, record) => (
        <Space size={[6, 6]} wrap>
          {(record.Ingredients || record.ingredients || []).map((ingredient, index) => (
            <Tag key={index} color="processing" variant="filled" className="mess-recipe-ingredient">
              {ingredient.ItemDetail?.name || 'Item'}: {parseFloat(ingredient.quantity_per_serving).toFixed(3)} {ingredient.UOMDetail?.abbreviation}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: (_, record) => (
        <Space size={6}>
          <Button icon={<Edit2 size={13} />} onClick={() => handleEdit(record)}>Edit</Button>
          <Popconfirm permissionAction="delete" title="Delete recipe?" onConfirm={() => handleDelete(record.id)}>
            <PermissionButton permissionAction="delete" danger type="text" aria-label={`Delete ${record.name}`} icon={<Trash2 size={15} />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <section className="mess-design mess-page-stack">
      <MessPageHeader title="Recipe Master" description="Manage ingredient quantities for each serving." />
      <div className="workspace-data-panel inventory-table">
        <WorkspaceToolbar className="workspace-data-toolbar">
          <Input aria-label="Search recipes" className="mess-filter-search" prefix={<Search size={16} aria-hidden="true" />}
            placeholder="Search recipes" value={searchText} onChange={event => setSearchText(event.target.value)} allowClear />
          <div className="workspace-toolbar-actions">
            <PermissionButton permissionAction="create" type="primary" icon={<Plus size={16} />}
              onClick={() => { setEditingRecipe(null); form.resetFields(); setModalVisible(true); }}>New Recipe</PermissionButton>
          </div>
        </WorkspaceToolbar>
        <Table columns={columns} dataSource={recipes.filter(recipe => recipe.name?.toLowerCase().includes(searchText.trim().toLowerCase()))}
          rowKey="id" loading={loading} pagination={{ pageSize: 8 }} scroll={{ x: 700 }} />
      </div>

      <Modal title={editingRecipe ? 'Update Recipe' : 'Configure New Recipe'} open={modalVisible}
        onCancel={() => setModalVisible(false)} footer={null} width={720} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={onFinish} className="mess-recipe-editor">
          <Form.Item name="name" label="Dish Name" rules={[{ required: true }]}>
            <Input placeholder="e.g. Vegetable Biryani" />
          </Form.Item>
          <Form.Item name="description" label="Preparation Notes">
            <TextArea rows={2} placeholder="Brief instructions..." />
          </Form.Item>

          <Alert persistent type="info" showIcon closable={false} title="Ingredient quantities per serving"
            description="Enter the quantity for one serving. The system uses these amounts to calculate larger batches." />

          <Form.List name="items">
            {(fields, { add, remove }) => (
              <div className="mess-recipe-ingredients">
                {fields.map(({ key, name, ...restField }) => (
                  <div key={key} className="mess-recipe-editor-row">
                    <Form.Item {...restField} name={[name, 'item_id']} label="Material" rules={[{ required: true }]}>
                      <Select showSearch placeholder="Select item" optionFilterProp="children">
                        {items.map(item => <Option key={item.id} value={item.id}>{item.name}</Option>)}
                      </Select>
                    </Form.Item>
                    <Form.Item {...restField} name={[name, 'quantity_per_serving']} label="Qty/Person" rules={[{ required: true }]}>
                      <InputNumber precision={3} />
                    </Form.Item>
                    <Form.Item {...restField} name={[name, 'unit_id']} label="Unit" rules={[{ required: true }]}>
                      <Select placeholder="Unit">
                        {uoms.map(unit => <Option key={unit.id} value={unit.id}>{unit.abbreviation}</Option>)}
                      </Select>
                    </Form.Item>
                    <Button type="text" danger aria-label={`Remove ingredient ${name + 1}`} icon={<Trash2 size={16} />}
                      onClick={() => remove(name)} />
                  </div>
                ))}
                <Button className="mess-recipe-add" icon={<Plus size={16} />} onClick={() => add()}>
                  Add Ingredient Component
                </Button>
              </div>
            )}
          </Form.List>

          <div className="mess-recipe-actions">
            <Button onClick={() => setModalVisible(false)}>Cancel</Button>
            <PermissionButton permissionAction={editingRecipe ? 'edit' : 'create'} type="primary" htmlType="submit" loading={loading} icon={<Save size={16} />}>
              {editingRecipe ? 'Update Recipe' : 'Save Recipe'}
            </PermissionButton>
          </div>
        </Form>
      </Modal>
    </section>
  );
};

export default RecipeManagement;
