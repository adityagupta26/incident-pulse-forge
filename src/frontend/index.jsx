import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [selectedSpace, setSelectedSpace] = useState(null);
  const [manualSpaceKey, setManualSpaceKey] = useState('');
  const [postMortem, setPostMortem] = useState('');
  const [publishedPage, setPublishedPage] = useState(null);
  const [commentNotice, setCommentNotice] = useState('');
  const [followUpNotice, setFollowUpNotice] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const runTriage = async () => {
    setLoading(true);
    setError('');
    setCommentNotice('');
    try {
      const [triageRes, spacesRes] = await Promise.all([
        invoke('triageCurrentIssue'),
        invoke('listSpaces').catch(() => ({ spaces: [] })),
      ]);
      setData(triageRes);
      const list = spacesRes?.spaces || [];
      setSpaces(list);
      if (list.length > 0 && !selectedSpace) {
        setSelectedSpace({ label: `${list[0].name} (${list[0].key})`, value: list[0].key, spaceId: list[0].id || '' });
      }
    } catch (err) {
      setError(err.message || 'Failed to triage issue');
    } finally {
      setLoading(false);
    }
  };

  const handleDraftPostMortem = async () => {
    setError('');
    setBusyAction('draft');
    try {
      const res = await invoke('generatePostMortem');
      setPostMortem(res.markdown || '');
    } catch (err) {
      setError(err.message || 'Failed to generate post-mortem');
    } finally {
      setBusyAction('');
    }
  };

  const handlePostComment = async () => {
    setError('');
    setCommentNotice('');
    setBusyAction('comment');
    try {
      const res = await invoke('postTriageComment');
      setCommentNotice(`Posted triage brief to ${res.issueKey} (comment #${res.commentId}).`);
      if (res.state) {
        setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      }
    } catch (err) {
      setError(err.message || 'Failed to post triage comment');
    } finally {
      setBusyAction('');
    }
  };

  const handleCreateFollowUps = async () => {
    setError('');
    setFollowUpNotice('');
    setBusyAction('followups');
    try {
      const res = await invoke('createFollowUps');
      const keys = (res.followUps || []).map((f) => f.key).join(', ');
      setFollowUpNotice(`Created ${res.followUps?.length || 0} follow-up Jira task(s): ${keys}.`);
      if (res.state) {
        setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      }
    } catch (err) {
      setError(err.message || 'Failed to create follow-up tasks');
    } finally {
      setBusyAction('');
    }
  };

  const handlePublishPage = async () => {
    const spaceKey = selectedSpace?.value || manualSpaceKey.trim();
    if (!spaceKey) {
      setError('Select or enter a Confluence space key first.');
      return;
    }
    setError('');
    setPublishedPage(null);
    setBusyAction('publish');
    try {
      const res = await invoke('publishPostMortem', {
        spaceKey,
        spaceId: selectedSpace?.spaceId || '',
      });
      setPostMortem(res.markdown || '');
      setPublishedPage(res.page || null);
      if (res.state) {
        setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      }
    } catch (err) {
      setError(err.message || 'Failed to publish Confluence post-mortem');
    } finally {
      setBusyAction('');
    }
  };

  useEffect(() => {
    runTriage();
  }, []);

  if (loading) {
    return <Text>Analyzing incident &amp; searching Confluence runbooks...</Text>;
  }

  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="Triage Error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) {
    return <Text>No incident data available.</Text>;
  }

  const { triage, runbooks } = data;
  const severityAppearance = triage.severity === 'SEV-1' ? 'important' : 'primary';
  const confidenceAppearance =
    triage.confidence === 'High' ? 'success' : triage.confidence === 'Medium' ? 'inprogress' : 'default';
  const spaceOptions = spaces.map((s) => ({
    label: `${s.name} (${s.key})`,
    value: s.key,
    spaceId: s.id || '',
  }));

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Badge appearance={severityAppearance}>{triage.severity}</Badge>
        <Lozenge appearance={confidenceAppearance}>{triage.confidence} confidence</Lozenge>
        <Lozenge appearance="moved">{triage.ownerTeam}</Lozenge>
      </Inline>

      <Heading as="h3">{triage.category}</Heading>

      {error ? (
        <SectionMessage appearance="error" title="Action Error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {commentNotice ? (
        <SectionMessage appearance="success" title="Comment Posted">
          <Text>{commentNotice}</Text>
        </SectionMessage>
      ) : null}

      {followUpNotice ? (
        <SectionMessage appearance="success" title="Follow-Up Tasks Created">
          <Text>{followUpNotice}</Text>
        </SectionMessage>
      ) : null}

      {publishedPage ? (
        <SectionMessage appearance="success" title="Confluence Post-Mortem Published">
          <Text>
            Created <Link href={publishedPage.url}>{publishedPage.title}</Link> in space{' '}
            {publishedPage.spaceKey}.
          </Text>
        </SectionMessage>
      ) : null}

      <Text>
        <Text weight="bold">Blast radius:</Text> {triage.blastRadius}
      </Text>
      <Text>
        <Text weight="bold">Hypothesis:</Text> {triage.hypothesis}
      </Text>
      {triage.matchedKeywords && triage.matchedKeywords.length > 0 ? (
        <Text>
          <Text weight="bold">Matched signals:</Text> {triage.matchedKeywords.join(', ')}
        </Text>
      ) : null}

      <Box>
        <Heading as="h4">Safe Read-Only Verification Commands</Heading>
        <CodeBlock language="bash" text={triage.checks.join('\n')} />
      </Box>

      {triage.escalation && triage.escalation.length > 0 ? (
        <Box>
          <Heading as="h4">Escalation Checklist</Heading>
          {triage.escalation.map((step, idx) => (
            <Text key={idx}>• {step}</Text>
          ))}
        </Box>
      ) : null}

      <Box>
        <Heading as="h4">Matching Confluence Runbooks</Heading>
        {runbooks && runbooks.length > 0 ? (
          runbooks.map((rb) => (
            <Text key={rb.id}>
              • <Link href={rb.url}>{rb.title}</Link>
            </Text>
          ))
        ) : (
          <Text>No matching Confluence pages found for &quot;{triage.runbookQuery}&quot;.</Text>
        )}
      </Box>

      <Inline space="space.100" shouldWrap>
        <Button
          appearance="primary"
          isDisabled={busyAction !== ''}
          onClick={handlePostComment}
        >
          {busyAction === 'comment' ? 'Posting...' : 'Post Triage Comment'}
        </Button>
        <Button
          appearance="default"
          isDisabled={busyAction !== ''}
          onClick={handleCreateFollowUps}
        >
          {busyAction === 'followups' ? 'Creating...' : 'Create Follow-Up Tasks'}
        </Button>
        <Button
          appearance="default"
          isDisabled={busyAction !== ''}
          onClick={handleDraftPostMortem}
        >
          {busyAction === 'draft' ? 'Drafting...' : 'Draft Post-Mortem'}
        </Button>
        <Button appearance="subtle" isDisabled={busyAction !== ''} onClick={runTriage}>
          Re-run Triage
        </Button>
      </Inline>

      <Stack space="space.100">
        <Heading as="h4">Publish Post-Mortem to Confluence</Heading>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {spaceOptions.length > 0 ? (
            <Select
              appearance="default"
              options={spaceOptions}
              value={selectedSpace}
              onChange={(opt) => setSelectedSpace(opt)}
              placeholder="Select Confluence space"
            />
          ) : (
            <Textfield
              name="spaceKey"
              value={manualSpaceKey}
              onChange={(e) => setManualSpaceKey(e.target.value)}
              placeholder="Confluence space key (e.g. ENG)"
            />
          )}
          <Button
            appearance="primary"
            isDisabled={busyAction !== '' || !(selectedSpace?.value || manualSpaceKey.trim())}
            onClick={handlePublishPage}
          >
            {busyAction === 'publish' ? 'Publishing...' : 'Publish Page'}
          </Button>
        </Inline>
      </Stack>

      {data.state &&
      ((data.state.pages && data.state.pages.length > 0) ||
        (data.state.followUps && data.state.followUps.length > 0) ||
        (data.state.comments && data.state.comments.length > 0)) ? (
        <Box>
          <Heading as="h4">IncidentPulse History</Heading>
          {data.state.comments && data.state.comments.length > 0 ? (
            <Text>
              • Posted {data.state.comments.length} triage comment(s) (latest: #{data.state.comments[0].id})
            </Text>
          ) : null}
          {(data.state.pages || []).map((pg) => (
            <Text key={pg.pageId}>
              • Post-mortem: <Link href={pg.url}>{pg.title}</Link> ({pg.spaceKey})
            </Text>
          ))}
          {(data.state.followUps || []).map((fu) => (
            <Text key={fu.key}>
              • Follow-up: {fu.url && !fu.url.includes('api.atlassian.com') ? <Link href={fu.url}>{fu.key}</Link> : <Text weight="bold">{fu.key}</Text>} — {fu.summary}
            </Text>
          ))}
        </Box>
      ) : null}

      {postMortem ? (
        <Box>
          <Heading as="h4">Confluence Post-Mortem Draft (Markdown)</Heading>
          <CodeBlock language="markdown" text={postMortem} />
        </Box>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
