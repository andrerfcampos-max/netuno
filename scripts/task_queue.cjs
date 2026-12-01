const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const LEGACY_QUEUE_FILE = path.join(REPO_ROOT, 'task_queue.json');

/**
 * A fila fica no diretório Git COMUM (.git da pasta principal), e não na árvore de trabalho:
 * - é compartilhada por todas as worktrees (cada conversa pode ter a sua pasta/branch);
 * - não é versionada, então checkout/pull/commit nunca sobrescrevem o estado vivo da fila.
 */
function resolveQueueFile() {
  try {
    const commonDir = execSync('git rev-parse --path-format=absolute --git-common-dir', {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (commonDir) return path.join(commonDir, 'netuno_task_queue.json');
  } catch (e) {
    // Sem Git disponível: cai no arquivo legado
  }
  return LEGACY_QUEUE_FILE;
}

const QUEUE_FILE = resolveQueueFile();
const MUTEX_DIR = `${QUEUE_FILE}.lock`;

// Migração única: herda o histórico do task_queue.json antigo (versionado na raiz)
if (QUEUE_FILE !== LEGACY_QUEUE_FILE && !fs.existsSync(QUEUE_FILE) && fs.existsSync(LEGACY_QUEUE_FILE)) {
  try {
    fs.copyFileSync(LEGACY_QUEUE_FILE, QUEUE_FILE);
  } catch (e) {
    console.warn('[TaskQueue] Não foi possível migrar task_queue.json legado:', e.message);
  }
}

// Tarefa 'running' sem heartbeat por mais que isso é considerada abandonada.
// Tarefas longas DEVEM chamar `heartbeat <taskId>` periodicamente (ex: a cada 10 min).
const STALE_TIMEOUT_MS = 30 * 60 * 1000;
const MUTEX_STALE_MS = 15 * 1000;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Exclusão mútua entre processos para o ciclo ler-modificar-gravar da fila.
 * mkdir é atômico no sistema de arquivos: só um processo consegue criar o diretório.
 */
function withQueueMutex(fn) {
  const start = Date.now();
  while (true) {
    try {
      fs.mkdirSync(MUTEX_DIR);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const age = Date.now() - fs.statSync(MUTEX_DIR).mtimeMs;
        if (age > MUTEX_STALE_MS) {
          fs.rmSync(MUTEX_DIR, { recursive: true, force: true });
          continue;
        }
      } catch (e) { /* removido por outro processo */ }
      if (Date.now() - start > 30 * 1000) {
        throw new Error('Tempo esgotado aguardando a trava do arquivo da fila');
      }
      sleepSync(50);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(MUTEX_DIR, { recursive: true, force: true });
  }
}

function readQueue() {
  if (!fs.existsSync(QUEUE_FILE)) {
    return { version: '1.0', activeTaskId: null, queue: [] };
  }
  try {
    const raw = fs.readFileSync(QUEUE_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('[TaskQueue] Erro ao ler task_queue.json:', err.message);
    return { version: '1.0', activeTaskId: null, queue: [] };
  }
}

function writeQueue(data) {
  // Grava em arquivo temporário e renomeia: um leitor nunca vê JSON pela metade
  const tmp = `${QUEUE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, QUEUE_FILE);
}

function cleanStaleTasks(queueData) {
  const now = Date.now();
  let changed = false;

  for (const item of queueData.queue) {
    if (item.status === 'running') {
      const lastSign = item.heartbeatAt || item.startedAt;
      const started = lastSign ? new Date(lastSign).getTime() : 0;
      if (now - started > STALE_TIMEOUT_MS) {
        console.warn(`[TaskQueue] ⚠️ Tarefa ${item.id} expirou por inatividade (> ${STALE_TIMEOUT_MS / 60000} min sem heartbeat). Liberando vaga...`);
        item.status = 'timed_out';
        item.completedAt = new Date().toISOString();
        changed = true;
      }
    } else if (item.status === 'queued') {
      const created = item.createdAt ? new Date(item.createdAt).getTime() : 0;
      if (now - created > 2 * 60 * 60 * 1000) {
        console.warn(`[TaskQueue] ⚠️ Tarefa enfileirada ${item.id} expirou por abandono (> 2h sem início).`);
        item.status = 'failed';
        item.error = 'Expirou na fila (> 2h sem execução)';
        item.completedAt = new Date().toISOString();
        changed = true;
      }
    }
  }

  if (queueData.activeTaskId) {
    const active = queueData.queue.find(q => q.id === queueData.activeTaskId);
    if (!active || active.status !== 'running') {
      queueData.activeTaskId = null;
      changed = true;
    }
  }

  if (changed) {
    writeQueue(queueData);
  }
}

function enqueueUnsafe(description, conversationId = 'default') {
  const queueData = readQueue();
  cleanStaleTasks(queueData);

  const nextSeq = (queueData.queue.length > 0)
    ? Math.max(...queueData.queue.map(q => q.seq || 0)) + 1
    : 1;

  const id = `TASK-${nextSeq}`;
  const newItem = {
    id,
    seq: nextSeq,
    conversationId: conversationId || 'unknown',
    description: description || 'Tarefa sem descrição',
    status: 'queued',
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null
  };

  queueData.queue.push(newItem);
  writeQueue(queueData);

  console.log(`[TaskQueue] 📥 Tarefa ${id} enfileirada com sucesso na posição #${queueData.queue.filter(q => q.status === 'queued' || q.status === 'running').length}!`);
  return newItem;
}

function getNextEligibleTask(queueData) {
  const pending = queueData.queue.filter(q => q.status === 'queued');
  return pending.length > 0 ? pending[0] : null;
}

function acquireUnsafe(taskId) {
  const queueData = readQueue();
  cleanStaleTasks(queueData);

  const currentRunning = queueData.queue.find(q => q.status === 'running');
  if (currentRunning && currentRunning.id !== taskId) {
    return { success: false, reason: `Tarefa ${currentRunning.id} em execução (${currentRunning.description})` };
  }

  const nextEligible = getNextEligibleTask(queueData);
  if (!nextEligible || nextEligible.id !== taskId) {
    const currentPos = queueData.queue.filter(q => q.status === 'queued').findIndex(q => q.id === taskId);
    return { success: false, reason: `Aguardando a sua vez. Posição na fila: #${currentPos + 1}` };
  }

  nextEligible.status = 'running';
  nextEligible.startedAt = new Date().toISOString();
  queueData.activeTaskId = taskId;
  writeQueue(queueData);

  console.log(`[TaskQueue] 🚀 Lock adquirido com sucesso para ${taskId}! Pode iniciar a execução.`);
  return { success: true };
}

function completeUnsafe(taskId) {
  const queueData = readQueue();
  const item = queueData.queue.find(q => q.id === taskId);
  if (item) {
    item.status = 'completed';
    item.completedAt = new Date().toISOString();
  }
  if (queueData.activeTaskId === taskId) {
    queueData.activeTaskId = null;
  }
  writeQueue(queueData);
  console.log(`[TaskQueue] ✅ Tarefa ${taskId} concluída e vaga liberada na fila.`);
}

function failUnsafe(taskId, errorMsg = '') {
  const queueData = readQueue();
  const item = queueData.queue.find(q => q.id === taskId);
  if (item) {
    item.status = 'failed';
    item.error = errorMsg;
    item.completedAt = new Date().toISOString();
  }
  if (queueData.activeTaskId === taskId) {
    queueData.activeTaskId = null;
  }
  writeQueue(queueData);
  console.log(`[TaskQueue] ❌ Tarefa ${taskId} marcada como falha. Fila liberada para o próximo.`);
}

function heartbeatUnsafe(taskId) {
  const queueData = readQueue();
  const item = queueData.queue.find(q => q.id === taskId);
  if (!item || item.status !== 'running') {
    console.error(`[TaskQueue] ❌ ${taskId} não está em execução (status: ${item ? item.status : 'inexistente'}). O lock foi perdido: NÃO continue alterando arquivos; enfileire de novo.`);
    return false;
  }
  item.heartbeatAt = new Date().toISOString();
  writeQueue(queueData);
  console.log(`[TaskQueue] 💓 Heartbeat de ${taskId} registrado (lock renovado por ${STALE_TIMEOUT_MS / 60000} min).`);
  return true;
}

// Versões públicas: todo ler-modificar-gravar da fila passa pela trava entre processos
const enqueue = (...a) => withQueueMutex(() => enqueueUnsafe(...a));
const acquire = (...a) => withQueueMutex(() => acquireUnsafe(...a));
const complete = (...a) => withQueueMutex(() => completeUnsafe(...a));
const fail = (...a) => withQueueMutex(() => failUnsafe(...a));
const heartbeat = (...a) => withQueueMutex(() => heartbeatUnsafe(...a));
const showStatus = (...a) => withQueueMutex(() => showStatusUnsafe(...a));

async function waitTurn(taskId, maxWaitSeconds = 600) {
  const startTime = Date.now();
  console.log(`[TaskQueue] ⏳ Aguardando a vez da tarefa ${taskId} na fila (máx ${maxWaitSeconds}s)...`);

  while (Date.now() - startTime < maxWaitSeconds * 1000) {
    const res = acquire(taskId);
    if (res.success) {
      return true;
    }
    process.stdout.write(`\r[TaskQueue] ⏳ ${res.reason}. Aguardando liberação...`);
    await new Promise(r => setTimeout(r, 4000));
  }

  console.log(`\n[TaskQueue] ❌ Tempo limite de espera excedido para ${taskId}.`);
  return false;
}

function showStatusUnsafe() {
  const queueData = readQueue();
  cleanStaleTasks(queueData);
  console.log('\n================ STATUS DA FILA DE TAREFAS ================');
  console.log(`Tarefa Ativa em Execução: ${queueData.activeTaskId || 'NENHUMA (Fila Livre)'}`);
  console.log('------------------------------------------------------------');
  const activeItems = queueData.queue.filter(q => q.status === 'queued' || q.status === 'running');
  if (activeItems.length === 0) {
    console.log('Nenhuma tarefa pendente na fila.');
  } else {
    activeItems.forEach((q, idx) => {
      console.log(`${idx + 1}. [${q.status.toUpperCase()}] ${q.id} (${q.conversationId}): ${q.description}`);
    });
  }
  console.log('============================================================\n');
}

const args = process.argv.slice(2);
const command = args[0];

if (command === 'enqueue') {
  const desc = args[1] || 'Nova tarefa';
  const convId = args[2] || 'chat';
  const item = enqueue(desc, convId);
  console.log(JSON.stringify(item));
} else if (command === 'acquire') {
  const taskId = args[1];
  const res = acquire(taskId);
  if (!res.success) {
    console.error(res.reason);
    process.exit(1);
  }
} else if (command === 'wait') {
  const taskId = args[1];
  const maxWait = parseInt(args[2], 10) || 600;
  waitTurn(taskId, maxWait).then(ok => {
    if (!ok) process.exit(1);
  });
} else if (command === 'complete') {
  const taskId = args[1];
  complete(taskId);
} else if (command === 'fail') {
  const taskId = args[1];
  const reason = args.slice(2).join(' ');
  fail(taskId, reason);
} else if (command === 'heartbeat') {
  const taskId = args[1];
  if (!heartbeat(taskId)) process.exit(1);
} else if (command === 'status') {
  showStatus();
  console.log(`Arquivo da fila: ${QUEUE_FILE}`);
}

module.exports = {
  QUEUE_FILE,
  readQueue,
  writeQueue,
  enqueue,
  acquire,
  waitTurn,
  complete,
  fail,
  heartbeat,
  showStatus
};
