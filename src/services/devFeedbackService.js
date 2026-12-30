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
    const uniqueSuffix = Math.random().toString(36).slice(2, 7);
    const storagePath = `reports/${Date.now()}-${uniqueSuffix}-${safeName}`;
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

function isSoftDeletedMessage(row) {
  if (!row) return false;
  const ctx = String(row.page_context ?? row.pageContext ?? '');
  if (ctx.startsWith('__DELETED__')) return true;
  if (Array.isArray(row.replies) && row.replies.some((r) => r?.action === 'deleted')) {
    return true;
  }
  return false;
}

function extractStoragePaths(attachments = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const marker = `/object/public/${BUCKET_NAME}/`;
  const paths = [];
  for (const att of attachments) {
    const url = String(att?.url || '');
    const idx = url.indexOf(marker);
    if (idx !== -1) {
      const rawPath = url.slice(idx + marker.length).split('?')[0];
      if (rawPath) {
        paths.push(decodeURIComponent(rawPath));
      }
    }
  }
  return paths;
}

async function removeStorageAttachmentsBestEffort(client, attachments = []) {
  if (!client) return;
  const paths = extractStoragePaths(attachments);
  if (paths.length === 0) return;
  try {
    await client.storage.from(BUCKET_NAME).remove(paths);
  } catch {
    // Ignora se a política de DELETE no Storage ainda não estiver habilitada
  }
}

export function loadCachedFeedbacks() {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((m) => !isSoftDeletedMessage(m)) : [];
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

  const mapped = (data || []).filter((r) => !isSoftDeletedMessage(r)).map(mapRowToMessage);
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

export async function deleteDevFeedback(msgOrId) {
  const id = typeof msgOrId === 'string' ? msgOrId : msgOrId?.id;
  if (!id) throw new Error('ID da mensagem inválido.');

  const outbox = getOfflineFeedbackOutbox();
  const nextOutbox = outbox.filter((item) => item?.msg?.id !== id);
  const removedFromOutbox = nextOutbox.length !== outbox.length;
  if (removedFromOutbox) {
    saveOfflineFeedbackOutbox(nextOutbox);
  }

  const client = isCloudConfigured() ? getSupabaseClient() : null;
  if (!client) {
    saveCachedFeedbacks(loadCachedFeedbacks().filter((m) => m.id !== id));
    return { deleted: true, mode: 'local' };
  }

  if (!navigator.onLine) {
    if (removedFromOutbox) {
      saveCachedFeedbacks(loadCachedFeedbacks().filter((m) => m.id !== id));
      return { deleted: true, mode: 'outbox' };
    }
    throw new Error('Conecte-se à internet para excluir uma mensagem enviada à nuvem.');
  }

  const replyAttachments = Array.isArray(msgOrId?.replies)
    ? msgOrId.replies.flatMap((r) => (Array.isArray(r?.attachments) ? r.attachments : []))
    : [];
  const allAttachments = [
    ...(Array.isArray(msgOrId?.attachments) ? msgOrId.attachments : []),
    ...replyAttachments,
  ];
  await removeStorageAttachmentsBestEffort(client, allAttachments);

  const { data: deletedRows, error: deleteError } = await client
    .from('dev_feedback')
    .delete()
    .eq('id', id)
    .select('id');

  if (!deleteError && Array.isArray(deletedRows) && deletedRows.length > 0) {
    saveCachedFeedbacks(loadCachedFeedbacks().filter((m) => m.id !== id));
    return { deleted: true, mode: 'hard' };
  }

  // Fallback seguro caso a policy RLS de DELETE no Supabase ainda não tenha sido aplicada:
  // verifica se o registro ainda existe e realiza soft-delete via UPDATE (compatível com RLS atual).
  const { data: existing } = await client
    .from('dev_feedback')
    .select('id')
    .eq('id', id)
    .limit(1);

  if (!Array.isArray(existing) || existing.length === 0) {
    saveCachedFeedbacks(loadCachedFeedbacks().filter((m) => m.id !== id));
    return { deleted: true, mode: 'hard' };
  }

  const now = new Date().toISOString();
  const { error: softError } = await client
    .from('dev_feedback')
    .update({
      status: 'wont_fix',
      page_context: '__DELETED__',
      attachments: [],
      description: '[Mensagem excluída pelo usuário]',
      replies: [
        {
          id: `del-${Date.now()}`,
          author: 'Sistema',
          role: 'system',
          action: 'deleted',
          message: 'Mensagem excluída pelo usuário.',
          createdAt: now,
        },
      ],
      updated_at: now,
    })
    .eq('id', id);

  if (softError) {
    throw new Error(softError.message || deleteError?.message || 'Erro ao excluir mensagem.');
  }

  saveCachedFeedbacks(loadCachedFeedbacks().filter((m) => m.id !== id));
  return { deleted: true, mode: 'soft' };
}

export async function deleteDevFeedbackReply(id, existingReplies, replyId) {
  const client = isCloudConfigured() ? getSupabaseClient() : null;
  if (!client) throw new Error('Supabase não configurado.');
  if (!navigator.onLine) {
    throw new Error('Conecte-se à internet para excluir um comentário.');
  }

  const list = Array.isArray(existingReplies) ? existingReplies : [];
  const target = list.find((r) => r.id === replyId);
  if (target?.attachments?.length) {
    await removeStorageAttachmentsBestEffort(client, target.attachments);
  }

  const nextReplies = list.filter((r) => r.id !== replyId);
  const now = new Date().toISOString();
  const { error } = await client
    .from('dev_feedback')
    .update({
      replies: nextReplies,
      updated_at: now,
    })
    .eq('id', id);

  if (error) throw new Error(error.message || 'Erro ao excluir comentário.');

  const cached = loadCachedFeedbacks();
  saveCachedFeedbacks(
    cached.map((m) => (m.id === id ? { ...m, replies: nextReplies, updatedAt: now } : m))
  );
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
