import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea,
  xcss,
} from '@forge/react';
import { showFlag } from '@forge/bridge';
import { call, money, qty, pct, when, SeverityLozenge, VerdictLozenge, ErrorBox, LabelledToggle } from './shared.jsx';

const card = xcss({
  backgroundColor: 'color.background.neutral.subtle',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.150',
  flexGrow: 1,
  minWidth: '150px',
});

const Figure = ({ label, value, note = null, tone = undefined }) => (
  <Box xcss={card}>
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">{label}</Text>
      <Text size="large" weight="bold" color={tone}>{value}</Text>
      {note ? <Text size="small" color="color.text.subtlest">{note}</Text> : null}
    </Stack>
  </Box>
);

function FindingsTable({ report }) {
  const c = report.settings.currency;
  const rows = report.findings.map((f) => ({
    key: f.id,
    cells: [
      { key: 'sev', content: <SeverityLozenge severity={f.severity} /> },
      { key: 'item', content: <Text>{f.itemKey ?? '—'}</Text> },
      {
        key: 'what',
        content: (
          <Stack space="space.025">
            <Text weight="medium">{f.title}</Text>
            <Text size="small" color="color.text.subtle">{f.detail}</Text>
          </Stack>
        ),
      },
      { key: 'impact', content: <Text>{f.impact ? money(f.impact, c) : ''}</Text> },
    ],
  }));
  return (
    <DynamicTable
      head={{ cells: [
        { key: 'sev', content: 'Action', width: 10 },
        { key: 'item', content: 'Item', width: 10 },
        { key: 'what', content: 'Finding', width: 60 },
        { key: 'impact', content: 'Effect on amount due', width: 20 },
      ] }}
      rows={rows}
      rowsPerPage={10}
      emptyView={<Text>Nothing to report. Every line agrees with the contract.</Text>}
    />
  );
}

function LinesTable({ report }) {
  const c = report.settings.currency;
  const flagged = new Set(report.findings.filter((f) => f.severity !== 'info').map((f) => f.id));
  const rows = report.lines.map((l, i) => {
    const issues = (l.findings ?? []).filter((id) => flagged.has(id)).length;
    return {
      key: `${l.key}-${i}`,
      cells: [
        { key: 'item', content: <Text weight="medium">{l.key}</Text> },
        { key: 'desc', content: <Text size="small" maxLines={2}>{l.description ?? ''}</Text> },
        { key: 'unit', content: <Text>{l.unit ?? ''}</Text> },
        { key: 'cq', content: <Text>{qty(l.claimed?.cumQty)}</Text> },
        { key: 'xq', content: <Text>{qty(l.certified?.cumQty)}</Text> },
        { key: 'ca', content: <Text>{money(l.claimed?.amount, c)}</Text> },
        { key: 'xa', content: <Text>{money(l.certified?.amount, c)}</Text> },
        { key: 'flag', content: issues ? <Lozenge appearance="removed">{issues}</Lozenge> : l.carriedForward ? <Lozenge>carried</Lozenge> : null },
      ],
    };
  });
  return (
    <DynamicTable
      head={{ cells: [
        { key: 'item', content: 'Item', width: 8 },
        { key: 'desc', content: 'Description', width: 30 },
        { key: 'unit', content: 'Unit', width: 6 },
        { key: 'cq', content: 'Claimed to date', width: 11 },
        { key: 'xq', content: 'Certify to date', width: 11 },
        { key: 'ca', content: 'Claimed', width: 13 },
        { key: 'xa', content: 'Certify', width: 13 },
        { key: 'flag', content: '', width: 8 },
      ] }}
      rows={rows}
      rowsPerPage={15}
    />
  );
}

function ValuationTable({ report }) {
  const c = report.settings.currency;
  const { claimed: a, certified: b } = report.valuation;
  const row = (key, label, x, y, strong) => ({
    key,
    cells: [
      { key: 'l', content: strong ? <Text weight="bold">{label}</Text> : <Text>{label}</Text> },
      { key: 'a', content: <Text>{money(x, c)}</Text> },
      { key: 'b', content: strong ? <Text weight="bold">{money(y, c)}</Text> : <Text>{money(y, c)}</Text> },
      { key: 'd', content: <Text>{x === null || x === undefined || y === null || y === undefined || Math.abs(y - x) < 0.005 ? '' : money(y - x, c)}</Text> },
    ],
  });
  const rows = [
    row('work', 'Value of work done to date', a.work, b.work),
    row('mos', `Materials on site (${report.settings.materialsOnSitePct}%)`, a.materialsOnSite, b.materialsOnSite),
    row('gross', 'Gross valuation', a.gross, b.gross, true),
    row('ret', `Less retention (${report.settings.retentionPct}%)`, a.retention, b.retention),
    row('adv', 'Less advance recovered to date', a.advanceRecovery, b.advanceRecoveredCumulative),
    row('prev', 'Less previous certificates', a.previousCertificates, b.previousCertificates),
    row('due', 'Amount due this certificate', a.amountDue, b.amountDue, true),
  ];
  if (b.vat) rows.push(row('vat', `VAT (${report.settings.vatPct}%)`, null, b.vat));
  if (b.wht) rows.push(row('wht', `Less withholding tax (${report.settings.whtPct}%)`, null, b.wht));
  if (b.vat || b.wht) rows.push(row('pay', 'Payable to the contractor', null, b.payable, true));
  return (
    <Stack space="space.150">
      <DynamicTable
        head={{ cells: [
          { key: 'l', content: '', width: 40 },
          { key: 'a', content: 'Claimed', width: 20 },
          { key: 'b', content: 'Certify', width: 20 },
          { key: 'd', content: 'Difference', width: 20 },
        ] }}
        rows={rows}
      />
      <Text size="small" color="color.text.subtle">
        {report.valuation.unexplained && Math.abs(report.valuation.unexplained) >= 1
          ? `${money(report.valuation.unexplained, c)} of the difference is not traced to a single finding. Check the claim summary by hand.`
          : 'All of the difference is traced to the findings.'}
        {report.valuation.percentComplete !== null ? ` Work certified is ${pct(report.valuation.percentComplete)} of the contract sum.` : ''}
      </Text>
    </Stack>
  );
}

function Report({ result }) {
  const { report } = result;
  const c = report.settings.currency;
  const v = report.valuation;
  const n = report.counts;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <VerdictLozenge verdict={report.verdict} difference={v.difference} />
        <Text size="small" color="color.text.subtle">
          {`${result.fileName}${result.sheet ? ` (${result.sheet})` : ''} · ${n.critical} to adjust, ${n.warning} to check, ${n.info} notes`}
        </Text>
      </Inline>
      <Inline space="space.100" shouldWrap>
        <Figure label="Contractor claims" value={money(v.claimed.amountDue, c)} note="amount due this period" />
        <Figure label="Certify" value={money(v.certified.amountDue, c)} note={`certificate No. ${result.certNo}`} tone="color.text.success" />
        <Figure
          label="Difference"
          value={money(v.difference, c)}
          note={Math.abs(v.difference) < 1 ? 'agrees with the claim' : 'certified less claimed'}
          tone={v.difference < -0.5 ? 'color.text.danger' : undefined}
        />
      </Inline>
      {result.problems?.length ? (
        <SectionMessage appearance="warning" title="Some rows of the claim could not be read">
          <Stack space="space.050">
            {result.problems.slice(0, 5).map((p, i) => <Text key={i} size="small">{p}</Text>)}
          </Stack>
        </SectionMessage>
      ) : null}
      <Tabs id="claimcheck-report">
        <TabList>
          <Tab>{`Findings (${report.findings.length})`}</Tab>
          <Tab>{`Line items (${report.lines.length})`}</Tab>
          <Tab>Valuation</Tab>
        </TabList>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.150', width: '100%' })}><FindingsTable report={report} /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.150', width: '100%' })}><LinesTable report={report} /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.150', width: '100%' })}><ValuationTable report={report} /></Box></TabPanel>
      </Tabs>
    </Stack>
  );
}

function CertificateBanner({ state, onRevoke, busy }) {
  const cert = state.certificate;
  const c = state.contract?.settings?.currency;
  return (
    <SectionMessage appearance="success" title={`Certificate No. ${cert.certNo} issued ${when(cert.date)}`}>
      <Stack space="space.100">
        <Text>
          {`Amount due ${money(cert.amountDue, c)} against ${money(cert.claimedDue, c)} claimed, from ${cert.claimFile}.`}
          {cert.vat || cert.wht ? ` Payable ${money(cert.payable, c)} after tax.` : ''}
        </Text>
        {state.isLatest ? (
          <Inline>
            <LoadingButton appearance="subtle" isLoading={busy} onClick={onRevoke}>Revoke certificate</LoadingButton>
          </Inline>
        ) : (
          <Text size="small" color="color.text.subtle">Later certificates build on this one, so it can no longer be revoked.</Text>
        )}
      </Stack>
    </SectionMessage>
  );
}

const App = () => {
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [fileId, setFileId] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [confirming, setConfirming] = useState(false);

  const load = async () => {
    const res = await call('getIssueState');
    if (!res.ok) {
      setLoadError(res.error);
      return;
    }
    setLoadError(null);
    setState(res.data);
    const s = res.data;
    const remembered = s.certificate?.attachmentId ?? s.lastCheck?.attachmentId;
    const pick = s.files.find((f) => f.id === remembered) ?? s.files[0];
    setFileId((current) => (current && s.files.some((f) => f.id === current) ? current : pick?.id ?? null));
    if (!s.files.length) setPasting(true);
  };

  useEffect(() => {
    load();
  }, []);

  const source = () => (pasting ? { text: pasted } : { attachmentId: fileId });
  const currency = state?.contract?.settings?.currency;

  const run = async (name, label, extra = {}) => {
    setBusy(label);
    setError(null);
    const res = await call(name, { ...source(), ...extra });
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      if (res.code === 'STALE') setResult(null);
      return null;
    }
    return res.data;
  };

  const check = async () => {
    const data = await run('checkClaim', 'check');
    if (data) setResult(data);
  };

  const postReview = async () => {
    const data = await run('postReview', 'review');
    if (data) showFlag({ id: 'cc-review', title: 'Review posted as a comment', type: 'success', isAutoDismiss: true });
  };

  const certify = async () => {
    setConfirming(false);
    const data = await run('issueCertificate', 'certify', { expectedAmountDue: result.report.valuation.certified.amountDue });
    if (data) {
      showFlag({ id: 'cc-cert', title: `Certificate No. ${data.certificate.certNo} issued`, description: `Amount due ${money(data.certificate.amountDue, currency)}`, type: 'success', isAutoDismiss: true });
      await load();
    }
  };

  const revoke = async () => {
    setBusy('revoke');
    setError(null);
    const res = await call('revokeCertificate');
    setBusy(null);
    if (!res.ok) return setError(res.error);
    showFlag({ id: 'cc-revoke', title: `Certificate No. ${res.data.revoked} revoked`, type: 'info', isAutoDismiss: true });
    setResult(null);
    await load();
  };

  if (loadError) return <ErrorBox title="ClaimCheck could not load" error={loadError} />;
  if (!state) return <Spinner label="Loading ClaimCheck" />;

  if (!state.contract) {
    return (
      <SectionMessage appearance="information" title="Set up the contract first">
        <Text>
          {`ClaimCheck checks claims against the project's bill of quantities. A project admin can import it from the ClaimCheck page in the ${state.issue.projectKey} project sidebar.`}
        </Text>
      </SectionMessage>
    );
  }

  const options = state.files.map((f) => ({ label: `${f.filename} · ${when(f.created)}`, value: f.id }));
  const canCheck = pasting ? pasted.trim().length > 0 : Boolean(fileId);
  const certified = Boolean(state.certificate);
  const due = result?.report?.valuation?.certified?.amountDue;

  return (
    <Stack space="space.200">
      {certified ? <CertificateBanner state={state} onRevoke={revoke} busy={busy === 'revoke'} /> : null}

      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
          <Heading size="small">{certified ? `Claim behind certificate No. ${state.certNo}` : `Check the claim for certificate No. ${state.certNo}`}</Heading>
          {state.files.length ? <LabelledToggle id="cc-paste" label="Paste instead" isChecked={pasting} onChange={() => setPasting(!pasting)} /> : null}
        </Inline>
        {pasting ? (
          <TextArea
            placeholder="Paste the claim's measurement sheet here as CSV: item, description, unit, quantity to date, rate, amount"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            minimumRows={5}
            isMonospaced
          />
        ) : (
          <Select
            inputId="cc-file"
            options={options}
            value={options.find((o) => o.value === fileId) ?? null}
            onChange={(o) => setFileId(o?.value ?? null)}
            placeholder="Choose the claim attachment"
          />
        )}
        {!state.files.length && !pasting ? <Text size="small">Attach the contractor's claim as a CSV or .xlsx file, or paste it.</Text> : null}
        <Inline space="space.100" shouldWrap>
          <LoadingButton appearance="primary" isLoading={busy === 'check'} isDisabled={!canCheck || Boolean(busy)} onClick={check}>
            {result ? 'Check again' : 'Check claim'}
          </LoadingButton>
          {result ? (
            <LoadingButton isLoading={busy === 'review'} isDisabled={Boolean(busy)} onClick={postReview}>Post review as comment</LoadingButton>
          ) : null}
          {result && !certified && state.permissions.canCertify ? (
            <Button appearance="warning" isDisabled={Boolean(busy)} onClick={() => setConfirming(true)}>
              {`Issue certificate No. ${result.certNo}`}
            </Button>
          ) : null}
        </Inline>
      </Stack>

      <ErrorBox error={error} />
      {busy === 'certify' ? <Spinner label="Issuing certificate" /> : null}
      {result ? <Report result={result} /> : null}

      <ModalTransition>
        {confirming && result ? (
          <Modal onClose={() => setConfirming(false)}>
            <ModalHeader>
              <ModalTitle>{`Issue certificate No. ${result.certNo}?`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>
                  <Strong>{money(due, currency)}</Strong>
                  {` due to the contractor, against ${money(result.report.valuation.claimed.amountDue, currency)} claimed.`}
                </Text>
                {result.report.counts.critical || result.report.counts.warning ? (
                  <Text>{`${result.report.counts.critical} findings are already adjusted in this figure and ${result.report.counts.warning} are left for you to check.`}</Text>
                ) : null}
                <Text>The certificate is added to the project's ledger and posted on this issue. The next certificate is checked against it.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button appearance="primary" onClick={certify}>Issue certificate</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
