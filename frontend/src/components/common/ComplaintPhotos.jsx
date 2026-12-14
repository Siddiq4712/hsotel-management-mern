import { useWorkspaceFeedback } from './workspaceFeedback';
import React, { useEffect, useRef, useState } from 'react';
import { Button, Modal, Space, Spin, Typography } from 'antd';
import { studentAPI, wardenAPI } from '../../services/api';

export default function ComplaintPhotos({ role = 'student', complaint }) {
  const { message } = useWorkspaceFeedback();
  const photos = Array.isArray(complaint?.photos) ? complaint.photos : [];
  const [preview, setPreview] = useState(null);
  const [loadingKey, setLoadingKey] = useState(null);
  const version = useRef(0);
  const previewUrl = useRef(null);

  const releasePreview = () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
  };

  useEffect(() => {
    setPreview(null);
    setLoadingKey(null);
    return () => {
      ++version.current;
      releasePreview();
    };
  }, [role, complaint?.id]);

  const close = () => {
    ++version.current;
    releasePreview();
    setPreview(null);
    setLoadingKey(null);
  };

  const openPhoto = async (photo, index) => {
    const current = ++version.current;
    setLoadingKey(photo.key);
    try {
      const fetcher = role === 'warden' ? wardenAPI.getComplaintPhoto : studentAPI.getComplaintPhoto;
      const response = await fetcher(complaint.id, photo.key);
      if (current !== version.current) return;
      releasePreview();
      previewUrl.current = URL.createObjectURL(response.data);
      setPreview({
        url: previewUrl.current,
        name: photo.name || `complaint-${complaint.id}-photo-${index + 1}`,
        title: `Photo ${index + 1}${photo.name ? ` · ${photo.name}` : ''}`,
      });
    } catch (error) {
      if (current === version.current) message.error(error.message || 'Unable to load photo.');
    } finally {
      if (current === version.current) setLoadingKey(null);
    }
  };

  if (!photos.length) {
    return <Typography.Text type="secondary">No photos</Typography.Text>;
  }

  return (
    <>
      <Space wrap size="small">
        {photos.map((photo, index) => (
          <Button
            key={photo.key || index}
            size="small"
            loading={loadingKey === photo.key}
            onClick={() => openPhoto(photo, index)}
          >
            {photos.length === 1 ? 'View photo' : `Photo ${index + 1}`}
          </Button>
        ))}
      </Space>
      <Modal
        open={Boolean(preview)}
        title={preview?.title || 'Complaint photo'}
        footer={null}
        width={900}
        onCancel={close}
        destroyOnHidden
      >
        {loadingKey && <Spin />}
        {preview && (
          <div className="space-y-3">
            <img
              src={preview.url}
              alt={preview.title}
              style={{ maxWidth: '100%', maxHeight: '65vh', objectFit: 'contain' }}
            />
            <div>
              <a href={preview.url} download={preview.name}>Download photo</a>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
