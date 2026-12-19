import { McpServer, McpSummary, toolPrefixName } from './mcp';
import { McpCost, fmtTokens } from './mcpCost';

/**
 * What the MCP chip, its list and the hover say (0.4.21). The first line is always the answer: either "nothing to do"
 * or the one thing to do, with its saving. Plain words; the detail sits below it.
 */

export interface AdviceItem {
  label: string;
  description?: string;
  detail?: string;
  /** Text copied to the clipboard when the item is picked. */
  copy?: string;
  separator?: boolean;
}

export interface Advice {
  /** One sentence: what the user should know or do. */
  headline: string;
  action: boolean;
  chipText: string;
  /** Hover markdown, headline first. */
  hover: string;
  items: AdviceItem[];
}

interface Unused { server: McpServer; scope: string; saving: number | null }

/** About how many tokens a chat would save without this server: its share of the up-front MCP tokens, by tool count. */
function savingOf(name: string, cost: McpCost | null): number | null {
  if (!cost || !cost.servers.length) return null;
  const total = cost.servers.reduce((n, s) => n + s.tools, 0);
  const own = cost.servers.find((s) => s.server === toolPrefixName(name) || s.server === name);
  if (!own || !total) return null;
  // With tool search off, a server's full definitions are loaded in every chat.
  return cost.deferred ? Math.round((cost.upfrontTokens * own.tools) / total) : own.definitionTokens;
}

function about(n: number): string {
  return n >= 1000 ? fmtTokens(Math.round(n / 100) * 100) : String(Math.max(10, Math.round(n / 10) * 10));
}

function plural(n: number, one: string, many: string = one + 's'): string {
  return n === 1 ? one : many;
}

/** Plain size of the per-chat MCP cost. */
function sizeWord(tokens: number): string {
  return tokens < 5000 ? 'a small share' : tokens < 20000 ? 'a noticeable share' : 'a large share';
}

/** How often, in words. */
function useWord(calls: number, days: number): string {
  if (calls >= 50) return 'Used a lot';
  if (calls >= 5) return 'Used sometimes';
  if (calls >= 1) return 'Used rarely';
  return `No calls in ${days} days`;
}

function scopeWords(scope: string): string {
  return scope === 'user' ? 'all your projects' : 'this project only';
}

export function advise(s: McpSummary, cost: McpCost | null): Advice {
  const days = s.days;
  // Unused = set up for Claude Code, and not one call in the window. Never claimed from a scan that is still partial.
  const unused: Unused[] = s.partial ? [] : s.servers
    .filter((v) => v.calls === 0)
    .map((v) => ({ v, cc: v.sources.find((x) => x.client === 'Claude Code') }))
    .filter((x) => !!x.cc)
    .map((x) => ({ server: x.v, scope: x.cc!.scope, saving: savingOf(x.v.name, cost) }));
  const searchOff = !!cost && !cost.deferred && cost.upfrontTokens >= 10000;

  let headline: string;
  let why: string;
  let action = false;
  if (s.partial && !searchOff) {
    headline = 'Still reading your Claude Code chat history to see which MCP servers you use.';
    why = 'This finishes by itself in a few minutes.';
  } else if (searchOff) {
    action = true;
    headline = `High MCP overhead: tool search is off, so every chat loads all MCP tool definitions at the start (${fmtTokens(cost!.upfrontTokens)} tokens). Consider turning it on.`;
    why = 'With tool search on, Claude loads a tool\'s full definition only when it needs that tool.';
  } else if (unused.length) {
    action = true;
    const names = unused.slice(0, 2).map((u) => u.server.name).join(' and ') + (unused.length > 2 ? ` and ${unused.length - 2} more` : '');
    const total = unused.reduce((n, u) => n + (u.saving ?? 0), 0);
    headline = `Consider removing ${names}: Claude Code made no calls to ${plural(unused.length, 'it', 'them')} in the last ${days} days.`;
    why = `Each MCP server's tool names and instructions take some context at the start of every chat.${total ? ` Estimated saving: about ${about(total)} tokens per chat.` : ''} Keep a server you need now and then.`;
  } else {
    const mine = s.servers.filter((v) => v.sources.some((x) => x.client === 'Claude Code')).length;
    headline = `All good: Claude Code called all ${mine} MCP ${plural(mine, 'server')} you set up in the last ${days} days.`;
    why = cost
      ? `Together they take about ${about(cost.upfrontTokens)} tokens at the start of every chat, ${sizeWord(cost.upfrontTokens)}.` + (cost.deferred && cost.deferredTokens ? ` Their full tools (${fmtTokens(cost.deferredTokens)} tokens) load only when Claude uses one.` : '')
      : 'Nothing to remove.';
  }

  const chipText = searchOff ? 'MCP: high overhead' : s.partial ? 'MCP: checking' : unused.length ? `MCP: ${unused.length} to review` : 'MCP: all good';

  const items: AdviceItem[] = [];
  if (searchOff) {
    items.push({
      label: '$(lightbulb) Turn on tool search',
      detail: 'In ~/.claude/settings.json, remove ENABLE_TOOL_SEARCH=false from the env block, then start a new chat. Pick this to copy the line to use instead.',
      copy: '"ENABLE_TOOL_SEARCH": "true"'
    });
  }
  for (const u of unused) {
    const cmd = `claude mcp remove "${u.server.name}" -s ${u.scope}`;
    items.push({
      label: `$(trash) Remove ${u.server.name}`,
      description: `no calls in ${days} days`,
      detail: `${u.saving ? `Estimated saving: about ${about(u.saving)} tokens per chat. ` : ''}Pick this to copy the removal command; nothing changes until you run it in a terminal. You can add the server back any time.`,
      copy: cmd
    });
  }

  items.push({ label: 'Your MCP servers', separator: true });
  const costOf = new Map((cost?.servers ?? []).map((c) => [c.server, c]));
  const unusedSet = new Set(unused.map((u) => u.server.name));
  const ordered = [...s.servers].sort((a, b) => Number(unusedSet.has(b.name)) - Number(unusedSet.has(a.name)) || b.calls - a.calls || a.name.localeCompare(b.name));
  for (const v of ordered) {
    const cc = v.sources.find((x) => x.client === 'Claude Code');
    const others = [...new Set(v.sources.map((x) => x.client).filter((c) => c !== 'Claude Code'))];
    let description: string;
    let detail: string;
    const counted = v.calls > 0 ? ` · ${v.calls} ${plural(v.calls, 'time')} in ${days} days` : '';
    const c = costOf.get(toolPrefixName(v.name)) ?? costOf.get(v.name);
    const per = savingOf(v.name, cost);
    const costText = c
      ? cost && cost.deferred
        ? ` Takes an estimated ${about(per ?? 0)} tokens at the start of every chat; its ${c.tools} ${plural(c.tools, 'tool')} (${fmtTokens(c.definitionTokens)} tokens in full) load only when Claude uses one.`
        : ` Takes ${fmtTokens(c.definitionTokens)} tokens at the start of every chat (${c.tools} ${plural(c.tools, 'tool')}).`
      : '';
    if (cc) {
      description = useWord(v.calls, days) + counted;
      detail = `Set up for Claude Code in ${scopeWords(cc.scope)}.` + costText + (others.length ? ` Also set up in ${others.join(', ')}.` : '');
    } else if (v.sources.length) {
      description = `Only in ${others.join(', ')}`;
      detail = `Not set up for Claude Code, so it costs Claude chats nothing. Use in ${others.join(', ')} is not tracked.`;
    } else {
      description = useWord(v.calls, days) + counted;
      detail = 'Comes with your Claude account or a plugin, not from a config file.' + costText;
    }
    items.push({ label: (unusedSet.has(v.name) ? '$(circle-slash) ' : v.calls > 0 ? '$(check) ' : '$(dash) ') + v.name, description, detail });
  }

  const hover = [
    `**${headline}**`,
    '',
    why,
    '',
    `Click the MCP chip on the strip to see ${action ? 'the recommendation and ' : ''}each server. Nothing is removed automatically.`
  ].join('\n');

  return { headline, action, chipText, hover, items };
}
