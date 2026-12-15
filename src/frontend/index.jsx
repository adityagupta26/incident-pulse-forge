import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  Link,
  SectionMessage,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);
  const [postMortem, setPostMortem] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const runTriage = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await invoke('triageCurrentIssue');
      setData(res);
    } catch (err) {
      setError(err.message || 'Failed to triage issue');
    } finally {
      setLoading(false);
    }
  };

  const handleDraftPostMortem = async () => {
    setError('');
    try {
      const res = await invoke('generatePostMortem');
      setPostMortem(res.markdown || '');
    } catch (err) {
      setError(err.message || 'Failed to generate post-mortem');
    }
  };

  useEffect(() => {
    runTriage();
  }, []);

  if (loading) {
    return <Text>Analyzing incident &amp; searching Confluence runbooks...</Text>;
  }

  if (error) {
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
  const appearance = triage.severity === 'SEV-1' ? 'important' : 'primary';

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Badge appearance={appearance}>{triage.severity}</Badge>
        <Heading as="h3">{triage.category}</Heading>
      </Inline>

      <Text>
        <Text weight="bold">Blast radius:</Text> {triage.blastRadius}
      </Text>
      <Text>
        <Text weight="bold">Hypothesis:</Text> {triage.hypothesis}
      </Text>

      <Box>
        <Heading as="h4">Safe Verification Commands</Heading>
        <CodeBlock language="bash" text={triage.checks.join('\n')} />
      </Box>

      <Box>
        <Heading as="h4">Matching Confluence Runbooks</Heading>
        {runbooks && runbooks.length > 0 ? (
          runbooks.map((rb) => (
            <Text key={rb.id}>
              • <Link href={rb.url}>{rb.title}</Link>
            </Text>
          ))
        ) : (
          <Text>No matching Confluence pages found for "{triage.runbookQuery}".</Text>
        )}
      </Box>

      <Inline space="space.100">
        <Button appearance="primary" onClick={handleDraftPostMortem}>
          Draft Post-Mortem
        </Button>
        <Button appearance="subtle" onClick={runTriage}>
          Re-run Triage
        </Button>
      </Inline>

      {postMortem ? (
        <Box>
          <Heading as="h4">Confluence Post-Mortem Draft</Heading>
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
