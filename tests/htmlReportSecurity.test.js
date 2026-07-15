import test from 'node:test';
import assert from 'node:assert/strict';
import { generateHtmlReport } from '../src/reports/generateHtmlReport.js';

test('HTML report never emits executable or non-HTTP evidence links', () => {
  const html = generateHtmlReport({
    id: 'security_report',
    claims: [{
      claim: { id: 'claim_001', text: 'Example claim' },
      evidenceRoom: {
        evidences: [
          { id: 'ev_001', title: 'Unsafe evidence', url: 'javascript:alert(1)' },
          { id: 'ev_002', title: 'Safe evidence', url: 'https://example.com/report' },
        ],
      },
    }],
    inferenceReport: {
      evidenceRoom: [
        { id: 'evg_001', title: 'Unsafe inference evidence', url: 'data:text/html,<script>alert(1)</script>' },
      ],
    },
    audit: {
      onChainAnchor: { status: 'anchored', explorerUrl: 'javascript:alert(2)' },
    },
  });

  assert.equal(/href=["']\s*(?:javascript|data):/i.test(html), false);
  assert.match(html, /href="https:\/\/example\.com\/report"/);
});
