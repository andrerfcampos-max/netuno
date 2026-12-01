import fs from 'fs';
import { execSync, spawn } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const taskQueue = require('./scripts/task_queue.cjs');

function readWorkflow() {
  return JSON.parse(fs.readFileSync('workflow.json', 'utf8'));
}

function writeWorkflow(workflow) {
  fs.writeFileSync('workflow.json', JSON.stringify(workflow, null, 2), 'utf8');
}

function logToHistory(stepId, stepName) {
  console.log(`\n[Logs] Registrando Etapa ${stepId} no histórico de implementações...`);
  const dateStr = new Date().toLocaleDateString('pt-BR');
  const entry = `\n### [${dateStr}] Etapa ${stepId} Concluída Automaticamente\n- **${stepName}** foi executada e validada com sucesso pelo agente orquestrador.\n`;
  
  try {
    fs.appendFileSync('historico_implementacoes.md', entry, 'utf8');
    console.log("[Logs] Histórico atualizado com sucesso!");
  } catch (e) {
    console.log(`[Logs] Erro ao atualizar histórico: ${e.message}`);
  }
}

const ORCHESTRATOR_FILES = ['workflow.json', 'historico_implementacoes.md'];

/**
 * Retrato dos arquivos com alteração pendente (modificados ou não rastreados) e o hash do conteúdo.
 * Usado para commitar SOMENTE o que a etapa alterou, nunca alterações de outras conversas.
 */
function snapshotDirtyFiles() {
  const out = execSync('git status --porcelain -z -uall', { encoding: 'utf8' });
  const entries = out.split('\0').filter(Boolean);
  const files = new Map();
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const status = e.slice(0, 2);
    const file = e.slice(3);
    if (status[0] === 'R' || status[0] === 'C') i++; // -z: renomeação traz o caminho antigo no item seguinte
    let hash = 'deleted';
    if (fs.existsSync(file)) {
      hash = execSync(`git hash-object -- "${file}"`, { encoding: 'utf8' }).trim();
    }
    files.set(file, hash);
  }
  return files;
}

function runGitCommit(stepId, stepName, before) {
  console.log(`\n[Git] Salvando estado (commit & push) para a Etapa ${stepId}...`);
  try {
    const after = snapshotDirtyFiles();
    const ownFiles = [];
    const foreignTouched = [];
    for (const [file, hash] of after) {
      // Arquivos de controle gravados pelo próprio orquestrador nesta etapa
      if (ORCHESTRATOR_FILES.includes(file)) ownFiles.push(file);
      else if (!before.has(file)) ownFiles.push(file);
      else if (before.get(file) !== hash) foreignTouched.push(file);
    }
    if (foreignTouched.length > 0) {
      // Arquivos que já tinham alteração de outra conversa e a etapa também mexeu: não dá para separar
      console.log(`[Git] ⛔ Commit NÃO realizado: arquivos já estavam alterados antes da etapa e foram mexidos de novo:\n  ${foreignTouched.join('\n  ')}\nRevise manualmente o que é desta etapa e commite só isso.`);
      return false;
    }
    if (ownFiles.length === 0) {
      console.log('[Git] Nenhum arquivo alterado por esta etapa. Nada a commitar.');
      return true;
    }
    for (const file of ownFiles) {
      execSync(`git add -A -- "${file}"`);
    }
    execSync(`git commit -m "feat: Concluída Etapa ${stepId} - ${stepName}"`);
    console.log("[Git] Commit realizado com sucesso!");
    console.log("[Git] Enviando para GitHub/Vercel (git push origin main)...");
    execSync('git push origin main');
    console.log("🚀 [Deploy] Push concluído com sucesso! Vercel atualizando automaticamente.");
    return true;
  } catch (e) {
    console.log(`[Git] Erro ao realizar commit/push: ${e.message}`);
    return false;
  }
}

function processStep(step) {
  console.log(`\n=================================================`);
  console.log(`🚀 INICIANDO ETAPA ${step.id}: ${step.name}`);
  console.log(`=================================================\n`);

  const prompt = step.prompt || `Implemente a etapa ${step.id}: ${step.name}. Teste, valide e garanta o funcionamento.`;
  
  // Usando a CLI nativa da IDE (agy) para rodar o agente!
  const agyCommand = `agy do "Atue como Arquiteto e Engenheiro Front-End e execute rigorosamente esta tarefa: ${prompt.replace(/"/g, '\\"')}"`;
  
  console.log(">> Enviando instruções para a CLI do Antigravity (agy)...\n");
  // Assíncrono (spawn) para não bloquear o processo: o heartbeat da fila continua rodando
  // stdio: 'inherit' permite que os logs do agente apareçam direto no seu terminal
  return new Promise((resolve) => {
    const child = spawn(agyCommand, { stdio: 'inherit', shell: true });
    child.on('error', (error) => {
      console.log(`⚠️ A execução falhou ou foi interrompida. Detalhes: ${error.message}`);
      resolve(false);
    });
    child.on('exit', (code) => {
      if (code === 0) {
        console.log(`✅ Agente confirmou a conclusão da Etapa ${step.id} com sucesso.`);
        resolve(true);
      } else {
        console.log(`⚠️ A execução falhou ou foi interrompida (código ${code}).`);
        resolve(false);
      }
    });
  });
}

async function main() {
  console.log("Iniciando Orquestrador Autônomo (Node.js)...");
  let workflow;
  try {
    workflow = readWorkflow();
  } catch (e) {
    console.log("Erro ao ler o workflow.json", e.message);
    return;
  }
  
  for (let i = 0; i < workflow.steps.length; i++) {
    const step = workflow.steps[i];
    if (step.status === 'pending') {
      const taskItem = taskQueue.enqueue(`Orquestrador Etapa ${step.id}: ${step.name}`, 'run_automation');
      // Só executa com o lock garantido: nunca roda em paralelo com outra conversa
      const lockAcquired = await taskQueue.waitTurn(taskItem.id);
      if (!lockAcquired) {
        taskQueue.fail(taskItem.id, 'Tempo esgotado aguardando a vez na fila');
        console.log(`❌ [Orquestrador] Fila ocupada por outra conversa. Etapa ${step.id} não executada; rode de novo depois.`);
        break;
      }

      // Renova o lock enquanto o agente trabalha (etapas podem passar de 30 min)
      const heartbeatTimer = setInterval(() => taskQueue.heartbeat(taskItem.id), 5 * 60 * 1000);
      const dirtyBefore = snapshotDirtyFiles();
      const success = await processStep(step);
      clearInterval(heartbeatTimer);

      if (success) {
        step.status = 'completed';
        writeWorkflow(workflow);
        logToHistory(step.id, step.name);
        const committed = runGitCommit(step.id, step.name, dirtyBefore);
        if (!committed) {
          taskQueue.fail(taskItem.id, 'Commit não realizado (ver log do orquestrador)');
          console.log(`❌ O loop autônomo pausou na Etapa ${step.id} para intervenção humana.`);
          break;
        }
        taskQueue.complete(taskItem.id);
        
        console.log(`♻️ Contexto resetado com sucesso para a próxima etapa.`);
      } else {
        taskQueue.fail(taskItem.id, 'Falha durante execução do agente');
        console.log(`❌ O loop autônomo pausou na Etapa ${step.id} para intervenção humana.`);
        break;
      }
    }
  }
  console.log("\n🎉 Processo de orquestração finalizado.");
}

main();
