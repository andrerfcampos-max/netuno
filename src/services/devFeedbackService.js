import { getSupabaseClient, isCloudConfigured } from './supabase';

const OUTBOX_STORAGE_KEY = 'netuno_feedback_outbox_v1';
const LOCAL_CACHE_KEY = 'netuno_feedback_cache_v1';
const BUCKET_NAME = 'dev-feedback-files';
const MAX_LOCAL_FILE_BYTES = 1.5 * 1024 * 1024;
const MAX_CLOUD_FILE_BYTES = 10 * 1024 * 1024;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo.'));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl, mimeType) {
  const parts = String(dataUrl || '').split(',');
  if (parts.length < 2) return null;
  const bin = atob(parts[1]);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    arr[i] = bin.charCodeAt(i);
  }
  return new Blob([arr], { type: mimeType || 'application/octet-stream' });
}

function detectAttachmentKind(mimeType = '') {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

export async function uploadFeedbackAttachment(file) {
  const mimeType = file.type || 'application/octet-stream';
  const kind = detectAttachmentKind(mimeType);
  const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const client = isCloudConfigured() ? getSupabaseClient() : null;

  if (client && navigator.onLine) {
    if (file.size > MAX_CLOUD_FILE_BYTES) {
      throw new Error(`"${file.name}" excede o limite de 10 MB.`);
    }
    const safeName = (file.name || 'anexo').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `reports/${Date.now()}-${safeName}`;
    const { error } = await client.storage
      .from(BUCKET_NAME)
      .upload(storagePath, file, { contentType: mimeType });

    if (!error) {
      const { data } = client.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
      return {
        id,
        name: file.name,
        mimeType,
        size: file.size,
        url: data.publicUrl,
        kind,
      };
    }
  }

  if (file.size > MAX_LOCAL_FILE_BYTES) {
    throw new Error(`"${file.name}" excede 1.5 MB para armazenamento local/offline.`);
  }

  const dataUrl = await readFileAsDataUrl(file);
  return {
    id,
    name: file.name,
    mimeType,
    size: file.size,
    url: dataUrl,
    kind,
  };
}

function mapRowToMessage(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    priority: row.priority || 'medium',
    status: row.status || 'open',
    description: row.description,
    senderName: row.sender_name || 'Usuário Netuno',
    senderRole: row.sender_role || 'Equipe / Campo',
    pageContext: row.page_context || '',
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    replies: Array.isArray(row.replies) ? row.replies : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function loadCachedFeedbacks() {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedFeedbacks(list) {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify((list || []).slice(0, 60)));
  } catch {
    // ignore quota errors
  }
}

export async function fetchDevFeedbacks() {
  const client = isCloudConfigured() ? getSupabaseClient() : null;
  if (!client) return loadCachedFeedbacks();

  const { data, error } = await client
    .from('dev_feedback')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(error.message || 'Erro ao carregar mensagens.');
  }

  const mapped = (data || []).map(mapRowToMessage);
  saveCachedFeedbacks(mapped);
  return mapped;
}

export async function createDevFeedback(msg) {
  const client = isCloudConfigured() ? getSupabaseClient() : null;
  if (!client || !navigator.onLine) {
    throw new Error('OFFLINE_OR_UNAVAILABLE');
  }

  const { error } = await client.from('dev_feedback').insert({
    id: msg.id,
    title: msg.title,
    category: msg.category,
    priority: msg.priority || 'medium',
    status: msg.status || 'open',
    description: msg.description,
    sender_name: msg.senderName,
    sender_role: msg.senderRole,
    page_context: msg.pageContext || '',
    attachments: msg.attachments || [],
    replies: msg.replies || [],
    created_at: msg.createdAt,
    updated_at: msg.updatedAt,
  });

  if (error) {
    throw new Error(error.message || 'Erro ao enviar mensagem.');
  }

  const cached = loadCachedFeedbacks();
  saveCachedFeedbacks([msg, ...cached.filter((m) => m.id !== msg.id)]);
  return msg;
}

export async function updateDevFeedbackStatus(id, status, replies = null) {
  const client = isCloudConfigured() ? getSupabaseClient() : null;
  if (!client) throw new Error('Supabase não configurado.');

  const payload = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (replies !== null) {
    payload.replies = replies;
  }

  const { error } = await client.from('dev_feedback').update(payload).eq('id', id);
  if (error) throw new Error(error.message || 'Erro ao atualizar status.');
}

export async function addDevFeedbackReply(id, existingReplies, reply) {
  const client = isCloudConfigured() ? getSupabaseClient() : null;
  if (!client) throw new Error('Supabase não configurado.');

  const nextReplies = [
    ...(Array.isArray(existingReplies) ? existingReplies : []),
    {
      id: `rep-${Date.now()}`,
      author: reply.author,
      role: reply.role,
      message: reply.message,
      ...(Array.isArray(reply.attachments) && reply.attachments.length > 0
        ? { attachments: reply.attachments }
        : {}),
      createdAt: new Date().toISOString(),
    },
  ];

  const { error } = await client
    .from('dev_feedback')
    .update({
      replies: nextReplies,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  if (error) throw new Error(error.message || 'Erro ao enviar resposta.');
  return nextReplies;
}

export function getOfflineFeedbackOutbox() {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineFeedbackOutbox(items) {
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(items || []));
  } catch {
    // ignore storage quota
  }
}

export async function enqueueOfflineFeedback(msg, pendingFiles = []) {
  const serializedFiles = [];
  for (const file of pendingFiles) {
    if (file.size <= MAX_LOCAL_FILE_BYTES) {
      const dataUrl = await readFileAsDataUrl(file);
      serializedFiles.push({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        dataUrl,
      });
    }
  }
  const queue = getOfflineFeedbackOutbox();
  queue.push({ msg, files: serializedFiles, queuedAt: new Date().toISOString() });
  saveOfflineFeedbackOutbox(queue);
  return queue.length;
}

export async function flushOfflineFeedbackOutbox() {
  const queue = getOfflineFeedbackOutbox();
  if (queue.length === 0 || !navigator.onLine || !isCloudConfigured()) {
    return { sent: 0, remaining: queue.length };
  }

  const remaining = [];
  let sent = 0;

  for (const item of queue) {
    try {
      const uploaded = [...(item.msg.attachments || [])];
      for (const f of item.files || []) {
        const blob = dataUrlToBlob(f.dataUrl, f.mimeType);
        if (blob) {
          const fileObj = new File([blob], f.name, { type: f.mimeType });
          uploaded.push(await uploadFeedbackAttachment(fileObj));
        }
      }
      await createDevFeedback({ ...item.msg, attachments: uploaded });
      sent += 1;
    } catch {
      remaining.push(item);
    }
  }

  saveOfflineFeedbackOutbox(remaining);
  return { sent, remaining: remaining.length };
}
