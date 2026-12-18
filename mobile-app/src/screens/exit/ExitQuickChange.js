import TextInput from '../../components/common/Input';
import React, { useEffect, useState } from 'react';
import { Modal, ScrollView, View, KeyboardAvoidingView, Platform } from 'react-native';
import { Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import colors from '../../theme/colors';
import { workflowAPI } from '../../api/api';
import { heading, label, errorMessage, spacing, rowLayout } from './ExitUI';

const day = (ms) => new Date(ms + 19800000).toISOString().slice(0, 10);
const input = {
  color: colors.text,
  borderColor: colors.border,
  borderWidth: 1,
  borderRadius: 10,
  padding: 12,
  minHeight: 48,
};
export default function ExitQuickChange() {
  const [scopes, setScopes] = useState([]);
  const [data, setData] = useState(null);
  const [gate, setGate] = useState(false);
  const [date, setDate] = useState('');
  const [start, setStart] = useState('');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    let active = true;
    workflowAPI
      .listExitPolicyScopes()
      .then(async (response) => {
        const list = [];
        for (const scope of response.data.data.filter((s) => s.canEdit && s.role !== 'warden')) {
          const d = (await workflowAPI.getExitPolicy(scope.id, scope.scope)).data.data;
          if (d.canEdit && d.targets?.length) list.push(d);
        }
        if (active) setScopes(list);
      })
      .catch(() => {
        if (active) setFeedback('Quick changes unavailable. Refresh to retry.');
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (data || !feedback) return;
    const timer = setTimeout(() => setFeedback(''), 5000);
    return () => clearTimeout(timer);
  }, [data, feedback]);
  function close() {
    if (!busy) {
      setData(null);
      setFeedback('');
    }
  }
  async function run() {
    setBusy(true);
    setFeedback('');
    try {
      if (review) {
        await workflowAPI.publishExitPolicy(data.id, data.scope, review.body);
        setData(null);
        setFeedback('Change published');
      } else {
        const operationId = Date.now() + '-' + Math.random().toString(36).slice(2);
        const op = gate
          ? { type: 'addException', id: operationId, checkpoint: 'exit', date, start }
          : { type: 'setCalendarDay', date, value: 'Holiday' };
        const body = {
          schemaVersion: 2,
          operationId,
          operations: [op],
          revision: data.revision,
          revisions: data.revisions,
          reason,
        };
        const response = await workflowAPI.previewExitPolicy(data.id, data.scope, body);
        setReview({ body, results: response.data.data });
      }
    } catch (e) {
      setFeedback(errorMessage(e));
      if (e.response?.status === 409) setReview(null);
    } finally {
      setBusy(false);
    }
  }
  async function open(scope) {
    setBusy(true);
    try {
      const current = (await workflowAPI.getExitPolicy(scope.id, scope.scope)).data.data;
      if (!current.canEdit || !current.targets?.length) throw new Error('Workflow is unavailable.');
      setData(current);
      setReview(null);
      setFeedback('');
      setGate(false);
      setDate(day(current.serverTime));
      setStart('');
      setReason('');
    } catch (e) {
      setFeedback(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {scopes.map((scope) => (
        <Button key={scope.id} disabled={busy} onPress={() => open(scope)}>
          Quick change · {scope.name}
        </Button>
      ))}
      {!data && !!feedback && <Text accessibilityRole="alert">{feedback}</Text>}
      <Modal visible={!!data} transparent animationType="slide" onRequestClose={close}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)' }}
        >
          {data && (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{
                flexGrow: 0,
                maxHeight: '90%',
                backgroundColor: colors.card,
                borderTopLeftRadius: 22,
                borderTopRightRadius: 22,
              }}
              contentContainerStyle={{ ...spacing, padding: 22, paddingBottom: 42 }}
            >
              <Text style={heading}>{review ? 'Review changes' : 'Quick change'}</Text>
              <Text style={label}>{data.name} · IST</Text>
              {review ? (
                <>
                  <Text>
                    {date} · {gate ? 'Start verification at ' + start : 'Holiday'} · {reason}
                  </Text>
                  {review.results.map((r) => (
                    <Text key={r.id}>
                      {r.name} · {r.affected} planned gate requirements change
                    </Text>
                  ))}
                </>
              ) : (
                <>
                  <View style={rowLayout}>
                    <Button variant={gate ? 'secondary' : 'primary'} onPress={() => setGate(false)}>
                      Holiday
                    </Button>
                    {data.targets.every((t) => t.policy.gate?.exit?.mode === 'daily') && (
                      <Button variant={gate ? 'primary' : 'secondary'} onPress={() => setGate(true)}>
                        Gate timing
                      </Button>
                    )}
                  </View>
                  <View style={rowLayout}>
                    {['Today', 'Tomorrow'].map((v, i) => (
                      <Button
                        key={v}
                        variant="secondary"
                        onPress={() => setDate(day(data.serverTime + i * 86400000))}
                      >
                        {v}
                      </Button>
                    ))}
                  </View>
                  <Text style={label}>Date · YYYY-MM-DD</Text>
                  <TextInput accessibilityLabel="Date" style={input} value={date} onChangeText={setDate} />
                  {gate && (
                    <>
                      <Text style={label}>Start time · HH:MM</Text>
                      <TextInput
                        style={input}
                        accessibilityLabel="Start time"
                        value={start}
                        onChangeText={setStart}
                      />
                    </>
                  )}
                  <Text style={label}>Reason</Text>
                  <TextInput
                    style={input}
                    accessibilityLabel="Reason"
                    maxLength={120}
                    value={reason}
                    onChangeText={setReason}
                  />
                </>
              )}
              {gate ? (
                data.targets.map((t) => (
                  <Text key={t.id}>
                    {t.name} · Ends at {t.policy.gate.exit.end}{' '}
                    {t.policy.gate.exit.start > t.policy.gate.exit.end ? 'the following morning' : ''}. Normal
                    start resumes at {t.policy.gate.exit.start}.
                  </Text>
                ))
              ) : (
                <Text>Daily gate hours remain unchanged.</Text>
              )}
              {!!feedback && <Text accessibilityRole="alert">{feedback}</Text>}
              <Button loading={busy} disabled={!reason.trim() || !date || (gate && !start)} onPress={run}>
                {review ? 'Apply changes' : 'Review'}
              </Button>
              <Button disabled={busy} variant="secondary" onPress={() => (review ? setReview(null) : close())}>
                {review ? 'Back' : 'Cancel'}
              </Button>
            </ScrollView>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
