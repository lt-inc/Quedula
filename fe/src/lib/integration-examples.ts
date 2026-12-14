export const examples: Record<string, string> = {
  'free-posting-api': 'curl https://www.quedula.me/api/v1/accounts -H "Authorization: Bearer $QUEDULA_API_KEY"',
  mcp: JSON.stringify({
    mcpServers: {
      quedula: {
        command: 'node',
        args: ['/absolute/path/quedula-mcp.mjs'],
        env: { QUEDULA_MEDIA_DIR: '/absolute/path/media' },
      },
    },
  }, null, 2),
  n8n: [
    'YouTube · platform_json',
    '{"youtube_title":"Demo","youtube_privacy":"private","youtube_made_for_kids":false}',
    '',
    'TikTok · platform_json',
    '{"caption":"Demo","privacy_level":"SELF_ONLY","disable_comments":true,"disable_duet":true,"disable_stitch":true}',
  ].join('\n'),
  webhooks: `import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(headers, rawBody, secret) {
  const id = headers['x-quedula-id'];
  const ts = headers['x-quedula-timestamp'];
  if (!id || !/^\\d+$/.test(ts) || Math.abs(Date.now()/1000 - Number(ts)) > 300) return false;
  const digest = createHmac('sha256', secret)
    .update(ts + '.' + id + '.').update(rawBody).digest('hex');
  const actual = Buffer.from(headers['x-quedula-signature'] || '');
  const expected = Buffer.from('sha256=' + digest);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}`,
};
