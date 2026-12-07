// netuno-bridge.js - Ponte de dados entre o Web App Netuno e a Extensão SEI

console.log('[Netuno SEI Bridge] Inicializado na página do Netuno (v2.6).');

// Informa ao Web App que a extensão está presente e ativa
try {
  window.sessionStorage.setItem('netuno_sei_ext_installed', 'true');
  window.postMessage({ type: 'NETUNO_SEI_EXTENSION_INSTALLED', version: '2.6' }, '*');
} catch (_) {}

// Extrai o pacote mais recente salvo no localStorage do Netuno
function getLocalNetunoPackage() {
  try {
    const rawActive = localStorage.getItem('netuno_sei_active_package');
    if (rawActive) return JSON.parse(rawActive);
    const rawData = localStorage.getItem('netuno_sei_data');
    if (rawData) return JSON.parse(rawData);
  } catch (_) {}
  return null;
}

// Escuta mensagens do Netuno App com pacotes de relatório CAESB e confirmações de vínculo SEI
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data) return;

  if (event.data.type === 'NETUNO_SEI_SEND_PACKAGE') {
    const incoming = event.data.payload;
    const shouldOpenSeiTab = Boolean(event.data.openSeiTab);
    const shouldAutoPlay = Boolean(event.data.autoPlay);
    console.log('[Netuno SEI Bridge] Pacote recebido do Netuno:', incoming?.cidade, 'openSeiTab:', shouldOpenSeiTab);

    if (chrome.runtime?.id && incoming) {
      chrome.storage.local.get(['netuno_sei_package'], (res) => {
        const prev = res?.netuno_sei_package;
        const isPrevFreshPdf = Boolean(
          prev &&
          prev.pdfBase64 &&
          !prev.consumed &&
          (!prev.uploadedAt || (Date.now() - prev.uploadedAt) < 30 * 60 * 1000) &&
          (!prev.cidade || !incoming.cidade || prev.cidade === incoming.cidade)
        );

        const mergedPayload = (!incoming.pdfBase64 && isPrevFreshPdf)
          ? {
              ...prev,
              ...incoming,
              pdfBase64: prev.pdfBase64,
              fileName: prev.fileName,
              fileSize: prev.fileSize
            }
          : incoming;

        chrome.storage.local.set({
          netuno_sei_package: mergedPayload,
          netuno_sei_panel_open: true
        }, () => {
          window.postMessage({ type: 'NETUNO_SEI_PACKAGE_SAVED_SUCCESS' }, '*');

          if (shouldOpenSeiTab) {
            chrome.runtime.sendMessage({
              action: 'netuno_dispatch_to_sei',
              command: shouldAutoPlay && mergedPayload.pdfBase64 ? 'netuno_start_play' : 'netuno_open_panel',
              package: mergedPayload
            }, (dispatchRes) => {
              window.postMessage({
                type: 'NETUNO_SEI_DISPATCHED_TO_TAB',
                success: Boolean(dispatchRes?.success),
                openedNewTab: Boolean(dispatchRes?.openedNewTab)
              }, '*');
            });
          }
        });
      });
    }
  }

  if (event.data.type === 'NETUNO_SEI_PROCESS_APPLIED') {
    const numProc = String(event.data.numeroProcesso || '').trim();
    if (numProc && chrome.runtime?.id) {
      chrome.storage.local.get(['netuno_sei_pending_hydrant_updates'], (res) => {
        const list = Array.isArray(res?.netuno_sei_pending_hydrant_updates)
          ? res.netuno_sei_pending_hydrant_updates
          : [];
        const remaining = list.filter((item) => item.numeroProcesso !== numProc);
        chrome.storage.local.set({ netuno_sei_pending_hydrant_updates: remaining });
      });
    }
  }
});

// Entrega atualizações pendentes de Processos SEI gerados enquanto o Netuno estava fechado/inativo
function flushPendingSeiUpdates() {
  if (!chrome.runtime?.id) return;
  chrome.storage.local.get(['netuno_sei_pending_hydrant_updates'], (res) => {
    const list = Array.isArray(res?.netuno_sei_pending_hydrant_updates)
      ? res.netuno_sei_pending_hydrant_updates
      : [];
    list.forEach((entry) => {
      window.postMessage({ type: 'NETUNO_SEI_PROCESS_CREATED', payload: entry }, '*');
    });
  });
}

setTimeout(flushPendingSeiUpdates, 1500);

// Responde a solicitações diretas do Popup / Background da extensão
if (chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'netuno_pull_package_from_app') {
      const pkg = getLocalNetunoPackage();
      if (pkg && chrome.runtime?.id) {
        chrome.storage.local.set({
          netuno_sei_package: pkg
        }, () => {
          sendResponse({ success: true, package: pkg });
        });
        return true;
      }
      sendResponse({ success: false, package: null });
    }

    if (request.action === 'netuno_apply_sei_to_hydrants' && request.data) {
      window.postMessage({ type: 'NETUNO_SEI_PROCESS_CREATED', payload: request.data }, '*');
      sendResponse({ success: true });
    }
  });
}
