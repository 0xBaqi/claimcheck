import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea,
  Textfield,
  xcss,
} from '@forge/react';
import { showFlag } from '@forge/bridge';
import { call, money, pct, when, ErrorBox, LabelledToggle } from './shared.jsx';

const page = xcss({ padding: 'space.300', maxWidth: '1280px', width: '100%' });
const tile = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
  flexGrow: 1,
  minWidth: '180px',
});
const panel = xcss({ paddingTop: 'space.200', width: '100%' });

const Stat = ({ label, value, note = null }) => (
  <Box xcss={tile}>
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">{label}</Text>
      <Text size="large" weight="bold">{value}</Text>
      {note ? <Text size="small" color="color.text.subtlest">{note}</Text> : null}
    </Stack>
  </Box>
);

function Certificates({ data }) {
  const c = data.settings.currency;
  const s = data.ledgerSummary;
  if (!data.ledger.length) {
    return (
      <SectionMessage appearance="information" title="No certificates yet">
        <Text>Open the issue that holds the contractor's claim and use the ClaimCheck panel to check it and issue the first certificate.</Text>
      </SectionMessage>
    );
  }
  const chart = data.ledger.flatMap((cert) => [
    { cert: `No. ${cert.certNo}`, series: 'Claimed', amount: cert.claimedDue ?? 0 },
    { cert: `No. ${cert.certNo}`, series: 'Certified', amount: cert.amountDue ?? 0 },
  ]);
  const rows = data.ledger.map((cert) => ({
    key: String(cert.certNo),
    cells: [
      { key: 'no', content: <Text weight="medium">{`No. ${cert.certNo}`}</Text> },
      { key: 'issue', content: <Text>{cert.issueKey}</Text> },
      { key: 'date', content: <Text>{when(cert.date)}</Text> },
      { key: 'claimed', content: <Text>{money(cert.claimedDue, c)}</Text> },
      { key: 'due', content: <Text weight="medium">{money(cert.amountDue, c)}</Text> },
      { key: 'net', content: <Text>{money(cert.netCumulative, c)}</Text> },
      {
        key: 'flags',
        content: cert.findings?.critical ? <Lozenge appearance="removed">{`${cert.findings.critical} adjusted`}</Lozenge> : Math.abs((cert.claimedDue ?? 0) - (cert.amountDue ?? 0)) < 0.005 ? <Lozenge appearance="success">as claimed</Lozenge> : <Lozenge appearance="success">terms adjusted</Lozenge>,
      },
    ],
  }));
  return (
    <Stack space="space.300">
      <Inline space="space.150" shouldWrap>
        <Stat label="Certified to date (net)" value={money(s.netToDate, c)} note={`${s.count} certificates`} />
        <Stat label="Work certified" value={pct(s.percentComplete)} note="of the contract sum" />
        <Stat label="Retention held" value={money(s.retentionHeld, c)} />
        <Stat label="Claimed but not certified" value={money(s.claimedTotal - s.certifiedTotal, c)} note="across all certificates" />
      </Inline>
      <BarChart data={chart} xAccessor="cert" yAccessor="amount" colorAccessor="series" title="Claimed against certified, per certificate" />
      <DynamicTable
        head={{ cells: [
          { key: 'no', content: 'Certificate' },
          { key: 'issue', content: 'Issue' },
          { key: 'date', content: 'Issued' },
          { key: 'claimed', content: 'Claimed' },
          { key: 'due', content: 'Certified due' },
          { key: 'net', content: 'Net to date' },
          { key: 'flags', content: '' },
        ] }}
        rows={rows}
        rowsPerPage={20}
      />
    </Stack>
  );
}

const VARIATION_NAME = /variation|\bvo\b/i;
// The newest file is not always the right one when both are on the same issue, so go by the name first.
const pickFile = (kind, files) =>
  files.find((f) => VARIATION_NAME.test(f.filename) === (kind === 'variations')) ?? files[0];

function ContractImport({ kind, onDone, canConfigure }) {
  const [issueKey, setIssueKey] = useState('');
  const [files, setFiles] = useState(null);
  const [fileId, setFileId] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [needsConfirm, setNeedsConfirm] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const label = kind === 'boq' ? 'bill of quantities' : 'variations';

  const findFiles = async () => {
    setBusy('list');
    setError(null);
    setFiles(null);
    const res = await call('listFiles', { issueKey });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    setFiles(res.data.files);
    setFileId(pickFile(kind, res.data.files)?.id ?? null);
    if (!res.data.files.length) setError(`${res.data.issueKey} has no CSV or .xlsx attachments.`);
  };

  const importFile = async (replace = false) => {
    setBusy('import');
    setError(null);
    setNeedsConfirm(null);
    const payload = pasting ? { kind, replace, text: pasted, fileName: `pasted ${label}.csv` } : { kind, replace, issueKey, attachmentId: fileId };
    const res = await call('importContractFile', payload);
    setBusy(null);
    if (!res.ok) {
      if (res.code === 'CONFIRM_REPLACE') return setNeedsConfirm(res.error);
      return setError(res.error);
    }
    setOutcome(res.data);
    showFlag({ id: `cc-import-${kind}`, title: `Imported ${res.data.items} items`, type: 'success', isAutoDismiss: true });
    onDone();
  };

  if (!canConfigure) return null;
  const options = (files ?? []).map((f) => ({ label: f.filename, value: f.id }));
  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
        <Heading size="xsmall">{kind === 'boq' ? 'Import the bill of quantities' : 'Import variations'}</Heading>
        <LabelledToggle id={`cc-paste-${kind}`} label="Paste instead" isChecked={pasting} onChange={() => setPasting(!pasting)} />
      </Inline>
      {pasting ? (
        <TextArea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          minimumRows={5}
          isMonospaced
          placeholder="Paste as CSV with a header row: bill, item, description, unit, quantity, rate, amount"
        />
      ) : (
        <Stack space="space.100">
          <Text size="small">Attach the file to any issue in this project, then name the issue.</Text>
          <Inline space="space.100" alignBlock="end" shouldWrap>
            <Box xcss={xcss({ width: '180px' })}>
              <Label labelFor={`cc-issue-${kind}`}>Issue key</Label>
              <Textfield id={`cc-issue-${kind}`} value={issueKey} placeholder="CB-1" onChange={(e) => setIssueKey(e.target.value)} />
            </Box>
            <LoadingButton isLoading={busy === 'list'} isDisabled={!issueKey.trim() || Boolean(busy)} onClick={findFiles}>Find files</LoadingButton>
          </Inline>
          {files?.length ? (
            <Select inputId={`cc-file-${kind}`} options={options} value={options.find((o) => o.value === fileId) ?? null} onChange={(o) => setFileId(o?.value ?? null)} />
          ) : null}
        </Stack>
      )}
      <Inline space="space.100">
        <LoadingButton
          appearance="primary"
          isLoading={busy === 'import'}
          isDisabled={Boolean(busy) || (pasting ? !pasted.trim() : !fileId)}
          onClick={() => importFile(false)}
        >
          {`Import ${label}`}
        </LoadingButton>
      </Inline>
      {needsConfirm ? (
        <SectionMessage appearance="warning" title="Certificates already use this contract">
          <Stack space="space.100">
            <Text>{needsConfirm}</Text>
            <Inline><Button appearance="warning" onClick={() => importFile(true)}>Replace it anyway</Button></Inline>
          </Stack>
        </SectionMessage>
      ) : null}
      <ErrorBox error={error} />
      {outcome?.problems?.length ? (
        <SectionMessage appearance="warning" title={`Imported ${outcome.items} items from ${outcome.fileName}, with notes`}>
          <Stack space="space.050">{outcome.problems.slice(0, 8).map((p, i) => <Text key={i} size="small">{p}</Text>)}</Stack>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

function BoqTable({ items, currency }) {
  const rows = items.map((i) => ({
    key: i.key,
    cells: [
      { key: 'item', content: <Text weight="medium">{i.key}</Text> },
      { key: 'desc', content: <Text size="small" maxLines={2}>{i.description ?? ''}</Text> },
      { key: 'unit', content: <Text>{i.unit ?? ''}</Text> },
      { key: 'qty', content: <Text>{i.qty ?? '—'}</Text> },
      { key: 'rate', content: <Text>{money(i.rate, currency)}</Text> },
      { key: 'amount', content: <Text>{money(i.amount, currency)}</Text> },
      { key: 'tag', content: i.provisional ? <Lozenge>provisional</Lozenge> : i.ref ? <Lozenge appearance="new">{i.ref}</Lozenge> : null },
    ],
  }));
  return (
    <DynamicTable
      head={{ cells: [
        { key: 'item', content: 'Item' },
        { key: 'desc', content: 'Description' },
        { key: 'unit', content: 'Unit' },
        { key: 'qty', content: 'Quantity' },
        { key: 'rate', content: 'Rate' },
        { key: 'amount', content: 'Amount' },
        { key: 'tag', content: '' },
      ] }}
      rows={rows}
      rowsPerPage={25}
      emptyView={<Text>Nothing imported yet.</Text>}
    />
  );
}

function Contract({ data, reload }) {
  const c = data.settings.currency;
  const s = data.summary;
  return (
    <Stack space="space.300">
      {s ? (
        <Inline space="space.150" shouldWrap>
          <Stat label="Contract sum" value={money(s.contractSum, c)} note={data.settings.contractSum ? 'set in settings' : 'BoQ total'} />
          <Stat label="Bill of quantities" value={`${s.boqItems} items`} note={money(s.boqTotal, c)} />
          <Stat label="Variations" value={`${s.variationItems} items`} note={money(s.variationTotal, c)} />
        </Inline>
      ) : (
        <SectionMessage appearance="information" title="Start with the bill of quantities">
          <Text>ClaimCheck reads the priced BoQ as CSV or .xlsx. It needs an item column and a rate column; bill, description, unit, quantity and amount are read when present.</Text>
        </SectionMessage>
      )}
      {!data.canConfigure ? <Text color="color.text.subtle">Only a project admin can import or change the contract.</Text> : null}
      <Inline space="space.400" shouldWrap alignBlock="start">
        <Box xcss={xcss({ flexGrow: 1, minWidth: '300px' })}><ContractImport kind="boq" onDone={reload} canConfigure={data.canConfigure} /></Box>
        <Box xcss={xcss({ flexGrow: 1, minWidth: '300px' })}><ContractImport kind="variations" onDone={reload} canConfigure={data.canConfigure} /></Box>
      </Inline>
      {data.boq.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Contract items</Heading>
          <BoqTable items={[...data.boq, ...data.variations]} currency={c} />
        </Stack>
      ) : null}
    </Stack>
  );
}

const FIELDS = [
  { key: 'contractSum', label: 'Contract sum', help: 'Leave empty to use the BoQ total.', blank: true },
  { key: 'retentionPct', label: 'Retention (%)' },
  { key: 'retentionLimitPct', label: 'Retention limit (% of contract sum)' },
  { key: 'materialsOnSitePct', label: 'Materials on site certified at (%)' },
  { key: 'advanceAmount', label: 'Advance payment paid' },
  { key: 'advanceRecoveryStartPct', label: 'Advance recovery starts at (% certified)' },
  { key: 'advanceRecoveryRatePct', label: 'Recovery rate (% of each certificate)' },
  { key: 'advanceFullRecoveryByPct', label: 'Fully recovered by (% certified)' },
  { key: 'vatPct', label: 'VAT (%)' },
  { key: 'whtPct', label: 'Withholding tax (%)' },
  { key: 'overrunTolerancePct', label: 'Quantity overrun allowed before flagging (%)' },
];
const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR'].map((v) => ({ label: v, value: v }));
const POLICIES = [
  { label: 'Cap quantities at the BoQ and flag the excess', value: 'cap' },
  { label: 'Certify the excess but flag it', value: 'flag' },
];

function Settings({ data, reload }) {
  const [form, setForm] = useState(() => Object.fromEntries(Object.entries(data.settings).map(([k, v]) => [k, v === null ? '' : typeof v === 'number' ? String(v) : v])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const disabled = !data.canConfigure;

  const save = async () => {
    setBusy(true);
    setError(null);
    const settings = { ...form };
    for (const f of FIELDS) settings[f.key] = form[f.key] === '' ? (f.blank ? null : undefined) : form[f.key];
    const res = await call('saveSettings', { settings });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    showFlag({ id: 'cc-settings', title: 'Contract settings saved', type: 'success', isAutoDismiss: true });
    reload();
  };

  return (
    <Stack space="space.250">
      <Text color="color.text.subtle">These follow the FIDIC 1999 Red Book defaults (clauses 14.2 and 14.3). Change them to match the contract's particular conditions.</Text>
      <Inline space="space.200" shouldWrap>
        <Box xcss={xcss({ width: '160px' })}>
          <Label labelFor="cc-currency">Currency</Label>
          <Select inputId="cc-currency" isDisabled={disabled} options={CURRENCIES} value={CURRENCIES.find((o) => o.value === form.currency) ?? { label: form.currency, value: form.currency }} onChange={(o) => set('currency', o.value)} />
        </Box>
        <Box xcss={xcss({ minWidth: '320px', flexGrow: 1 })}>
          <Label labelFor="cc-policy">Claimed quantity above the BoQ</Label>
          <Select inputId="cc-policy" isDisabled={disabled} options={POLICIES} value={POLICIES.find((o) => o.value === form.overrunPolicy)} onChange={(o) => set('overrunPolicy', o.value)} />
        </Box>
      </Inline>
      <Inline space="space.200" rowSpace="space.200" shouldWrap>
        {FIELDS.map((f) => (
          <Box key={f.key} xcss={xcss({ width: '260px' })}>
            <Label labelFor={`cc-${f.key}`}>{f.label}</Label>
            <Textfield id={`cc-${f.key}`} isDisabled={disabled} value={form[f.key] ?? ''} placeholder={f.help ?? ''} onChange={(e) => set(f.key, e.target.value)} />
          </Box>
        ))}
      </Inline>
      <LabelledToggle id="cc-retmat" label="Deduct retention on materials on site" isDisabled={disabled} isChecked={Boolean(form.retentionOnMaterials)} onChange={() => set('retentionOnMaterials', !form.retentionOnMaterials)} />
      <ErrorBox error={error} />
      <Inline space="space.100">
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={disabled} onClick={save}>Save settings</LoadingButton>
      </Inline>
    </Stack>
  );
}

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);

  const load = async () => {
    const res = await call('getContract');
    if (!res.ok) return setError(res.error);
    setError(null);
    setData(res.data);
    setVersion((v) => v + 1);
  };
  useEffect(() => {
    load();
  }, []);

  return (
    <Box xcss={page}>
      <Stack space="space.300">
        <Stack space="space.050">
          <Heading size="large">ClaimCheck</Heading>
          <Text color="color.text.subtle">Interim payment claims checked against the contract before you certify them.</Text>
        </Stack>
        <ErrorBox title="ClaimCheck could not load" error={error} />
        {!data && !error ? <Spinner label="Loading the contract" /> : null}
        {data ? (
          <Tabs id="claimcheck-project">
            <TabList>
              <Tab>Certificates</Tab>
              <Tab>Contract</Tab>
              <Tab>Settings</Tab>
            </TabList>
            <TabPanel><Box xcss={panel}><Certificates data={data} /></Box></TabPanel>
            <TabPanel><Box xcss={panel}><Contract data={data} reload={load} /></Box></TabPanel>
            <TabPanel><Box xcss={panel}><Settings key={version} data={data} reload={load} /></Box></TabPanel>
          </Tabs>
        ) : null}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
