import { hashObject } from './hash.js';

export async function anchorReport(reportHash, config = {}) {
  const anchoredAt = new Date().toISOString();
  if (config.anchorTxHash || config.anchorExplorerUrl) {
    return {
      method: 'testnet_tx',
      txHash: config.anchorTxHash || extractTxHash(config.anchorExplorerUrl),
      explorerUrl: config.anchorExplorerUrl || '',
      anchoredAt,
      status: 'anchored',
    };
  }

  return {
    method: 'opentimestamps',
    timestampProof: `ots-pending:${hashObject({ reportHash, anchoredAt, purpose: 'gonka-truth-agent-v2' })}`,
    anchoredAt,
    status: 'pending_local_proof',
    note: 'No chain credentials were configured; the report hash is packaged as a transparent pending timestamp proof for later broadcast.',
  };
}

function extractTxHash(url = '') {
  const match = String(url).match(/0x[a-fA-F0-9]{64}/);
  return match?.[0] || '';
}
