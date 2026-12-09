import { Platform } from 'react-native';
import { AppAlert } from './appAlert';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { API_BASE_URL } from '../api/api';

export async function openComplaintPhoto(role, complaintId, photo) {
  let localUri;
  try {
    const token = await AsyncStorage.getItem('token');
    const url = `${API_BASE_URL}/${role}/complaints/${complaintId}/photos/${encodeURIComponent(photo.key)}`;
    if (Platform.OS === 'web') {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('Photo unavailable');
      const objectUrl = URL.createObjectURL(await response.blob());
      window.open(objectUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      return;
    }
    const ext = photo.mime === 'image/png' ? 'png' : photo.mime === 'image/webp' ? 'webp' : 'jpg';
    localUri = `${FileSystem.cacheDirectory}complaint-${complaintId}-${Date.now()}.${ext}`;
    const result = await FileSystem.downloadAsync(url, localUri, { headers: { Authorization: `Bearer ${token}` } });
    if (result.status !== 200) throw new Error('Photo unavailable');
    if (!await Sharing.isAvailableAsync()) throw new Error('Sharing is unavailable on this device.');
    await Sharing.shareAsync(result.uri, {
      mimeType: photo.mime || 'image/jpeg',
      dialogTitle: photo.name || 'Complaint photo',
    });
  } catch (error) {
    AppAlert.alert('Cannot open photo', error.message || 'Unable to open complaint photo.');
  } finally {
    if (localUri) await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
  }
}
