
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor, registerPlugin } from '@capacitor/core';

import './index.css';
import App from './App.jsx';

const NativeFileSaver = registerPlugin('FileSaverPlugin');
const RAW_CHUNK_SIZE = 192 * 1024; // Multiple of 3 bytes for clean Base64 chunks
const MIME_EXTENSIONS = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/json': 'json',
  'text/plain': 'txt',
  'text/html': 'html',
  'text/css': 'css',
  'text/javascript': 'js',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/flac': 'flac',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

const blobRegistry = new Map();
let nativeHooksInstalled = false;
let isSaving = false;

function isDownloadAnchor(link) {
  if (!(link instanceof HTMLAnchorElement)) return false;
  const href = link.getAttribute('href') || '';
  if (!href || href === '#' || href.startsWith('javascript:')) return false;
  if (link.hasAttribute('download')) return true;
  return href.startsWith('blob:') || href.startsWith('data:');
}

function dataUrlToBlob(dataUrl) {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1) {
    throw new Error('Invalid data URL.');
  }

  const header = dataUrl.slice(5, commaIndex);
  const payload = dataUrl.slice(commaIndex + 1);
  const isBase64 = header.endsWith(';base64') || header === 'base64';
  const mimeType = (isBase64 ? header.replace(/;?base64$/, '') : header) || 'application/octet-stream';

  if (isBase64) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  const decoded = decodeURIComponent(payload);
  return new Blob([decoded], { type: mimeType });
}

async function resolveHrefToBlob(href) {
  if (blobRegistry.has(href)) {
    return blobRegistry.get(href);
  }

  if (href.startsWith('data:')) {
    return dataUrlToBlob(href);
  }

  const response = await fetch(href);
  if (!response.ok) {
    throw new Error('Unable to read the generated file.');
  }

  return response.blob();
}

function blobSliceToBase64(blobSlice) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string' && result.includes(',')) {
        resolve(result.split(',')[1]);
      } else {
        reject(new Error('Unable to read file chunk.'));
      }
    };

    reader.onerror = () => reject(reader.error || new Error('File read failed.'));
    reader.readAsDataURL(blobSlice);
  });
}

function deriveFileName(link, blob) {
  const rawName = (link.getAttribute('download') || '').trim();
  const sanitized = rawName.replace(/[\\/:*?"<>|]/g, '_');
  if (sanitized) return sanitized;

  const ext = MIME_EXTENSIONS[blob.type] || 'bin';
  return `download.${ext}`;
}

async function saveAnchorDownload(link) {
  const href = link.href || link.getAttribute('href') || '';
  if (!href) return;

  if (isSaving) {
    window.alert('A file save is already in progress. Please finish it first.');
    return;
  }

  isSaving = true;
  let destinationOpened = false;

  try {
    const blob = await resolveHrefToBlob(href);

    if (!blob || !blob.size) {
      throw new Error('The generated file is empty.');
    }

    const fileName = deriveFileName(link, blob);
    const mimeType = blob.type || 'application/octet-stream';

    const destination = await NativeFileSaver.chooseDestination({
      fileName,
      mimeType,
    });

    if (destination?.cancelled) return;

    destinationOpened = true;

    for (let offset = 0; offset < blob.size; offset += RAW_CHUNK_SIZE) {
      const slice = blob.slice(offset, offset + RAW_CHUNK_SIZE);
      const chunkBase64 = await blobSliceToBase64(slice);
      await NativeFileSaver.writeChunk({ data: chunkBase64 });
    }

    const result = await NativeFileSaver.finishSave();

    if (result.size !== blob.size) {
      throw new Error(
        `File size mismatch. Expected ${blob.size} bytes, saved ${result.size} bytes.`
      );
    }

    destinationOpened = false;
    window.alert(`File saved successfully!\n${fileName} (${result.size} bytes)`);
  } catch (error) {
    console.error('Native download error:', error);

    if (destinationOpened) {
      try {
        await NativeFileSaver.abortSave();
      } catch (abortError) {
        console.error('Save cleanup error:', abortError);
      }
    }

    window.alert(`Unable to save file: ${error.message || 'Unknown error'}`);
  } finally {
    isSaving = false;
  }
}

function installNativeDownloadHooks() {
  if (nativeHooksInstalled || !Capacitor.isNativePlatform()) return;
  nativeHooksInstalled = true;

  // Ensure Capacitor WebView does not serve stale VitePWA-cached bundles across APK updates.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        registrations.forEach((registration) => registration.unregister());
      })
      .catch(() => {});
  }

  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);

  URL.createObjectURL = (obj) => {
    const url = origCreateObjectURL(obj);
    if (obj instanceof Blob) {
      blobRegistry.set(url, obj);
    }
    return url;
  };

  URL.revokeObjectURL = (url) => {
    // Delay cleanup so immediate revokeObjectURL() after link.click() cannot drop the Blob.
    setTimeout(() => {
      blobRegistry.delete(url);
      origRevokeObjectURL(url);
    }, 10000);
  };

  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function patchedAnchorClick() {
    if (isDownloadAnchor(this)) {
      void saveAnchorDownload(this);
      return;
    }
    return origAnchorClick.call(this);
  };
}

installNativeDownloadHooks();

function NativeDownloadHandler() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const handleDownload = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const link = target.closest('a');
      if (!isDownloadAnchor(link)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      void saveAnchorDownload(link);
    };

    document.addEventListener('click', handleDownload, true);

    return () => {
      document.removeEventListener('click', handleDownload, true);
    };
  }, []);

  return null;
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <NativeDownloadHandler />
    <App />
  </StrictMode>
);
