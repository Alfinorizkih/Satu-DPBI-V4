import React from 'react';

type ImageAlign = 'left' | 'center' | 'right';
type ImageWidth = '25' | '50' | '75' | '100';

function parseImageMeta(rawAlt: string): { alt: string; align: ImageAlign; width: ImageWidth } {
  const text = String(rawAlt || '');
  const pipeIdx = text.lastIndexOf('|');
  if (pipeIdx === -1) {
    return { alt: text.trim(), align: 'center', width: '100' };
  }
  const suffix = text.slice(pipeIdx + 1).trim();
  if (!/(^|;)\s*(align|width)\s*=/.test(suffix)) {
    return { alt: text.trim(), align: 'center', width: '100' };
  }
  let align: ImageAlign = 'center';
  let width: ImageWidth = '100';
  for (const part of suffix.split(';')) {
    const [k, v] = part.split('=').map((s) => s.trim().toLowerCase());
    if (k === 'align' && (v === 'left' || v === 'center' || v === 'right')) {
      align = v;
    } else if (k === 'width' && (v === '25' || v === '50' || v === '75' || v === '100')) {
      width = v;
    }
  }
  return { alt: text.slice(0, pipeIdx).trim(), align, width };
}

const IMAGE_WIDTH_CLASS: Record<ImageWidth, string> = {
  '25': 'w-full md:w-1/4',
  '50': 'w-full md:w-1/2',
  '75': 'w-full md:w-3/4',
  '100': 'w-full',
};

const IMAGE_ALIGN_CLASS: Record<ImageAlign, string> = {
  left: 'mr-auto',
  center: 'mx-auto',
  right: 'ml-auto',
};

function resolveVideoEmbed(
  rawUrl: string
): { kind: 'video'; src: string } | { kind: 'iframe'; src: string; provider: string } | { kind: 'link'; src: string } | null {
  const trimmed = String(rawUrl || '').trim();
  const isSafeScheme = trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed);
  if (!isSafeScheme) return null;

  const cleanPath = trimmed.split('?')[0].split('#')[0].toLowerCase();
  if (
    trimmed.startsWith('/api/') ||
    trimmed.startsWith('/assets/') ||
    cleanPath.endsWith('.mp4') ||
    cleanPath.endsWith('.webm')
  ) {
    return { kind: 'video', src: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      let vid = parsed.searchParams.get('v') || '';
      if (!vid && parsed.pathname.startsWith('/shorts/')) {
        vid = parsed.pathname.split('/')[2] || '';
      } else if (!vid && parsed.pathname.startsWith('/embed/')) {
        vid = parsed.pathname.split('/')[2] || '';
      }
      if (/^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
        return {
          kind: 'iframe',
          src: `https://www.youtube-nocookie.com/embed/${vid}`,
          provider: 'YouTube',
        };
      }
    } else if (host === 'youtu.be') {
      const vid = parsed.pathname.replace(/^\//, '').split('/')[0] || '';
      if (/^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
        return {
          kind: 'iframe',
          src: `https://www.youtube-nocookie.com/embed/${vid}`,
          provider: 'YouTube',
        };
      }
    } else if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const vid = parts[parts.length - 1] || '';
      if (/^\d{4,15}$/.test(vid)) {
        return {
          kind: 'iframe',
          src: `https://player.vimeo.com/video/${vid}`,
          provider: 'Vimeo',
        };
      }
    }
  } catch {
    return null;
  }

  return { kind: 'link', src: trimmed };
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: ![alt](url), [label](url), **bold**, *italic*, `code`
  const tokenRegex = /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\n]+)\*|`([^`]+)`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    if (match[2] !== undefined && match[3] !== undefined) {
      const safeSrc = match[3].startsWith('/') || /^https?:\/\//i.test(match[3]) ? match[3] : '';
      if (safeSrc) {
        const meta = parseImageMeta(match[2]);
        const widthCls = meta.width === '100' ? 'w-auto' : IMAGE_WIDTH_CLASS[meta.width];
        nodes.push(
          <img
            key={`img-${keyIdx++}`}
            src={safeSrc}
            alt={meta.alt || 'Dokumentasi artikel'}
            className={`my-3 rounded-xl max-h-96 ${widthCls} ${IMAGE_ALIGN_CLASS[meta.align]} border border-slate-200 dark:border-slate-800 object-cover`}
          />
        );
      }
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const href = match[5];
      const isSafe = href.startsWith('/') || /^https?:\/\//i.test(href) || /^mailto:/i.test(href);
      if (isSafe) {
        nodes.push(
          <a
            key={`lnk-${keyIdx++}`}
            href={href}
            target={href.startsWith('http') ? '_blank' : undefined}
            rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
            className="text-[#0284C7] dark:text-sky-400 underline underline-offset-2 font-medium hover:text-[#0369A1]"
          >
            {match[4]}
          </a>
        );
      } else {
        nodes.push(match[4]);
      }
    } else if (match[6] !== undefined) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-bold text-slate-900 dark:text-white">
          {match[6]}
        </strong>
      );
    } else if (match[7] !== undefined) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic">
          {match[7]}
        </em>
      );
    } else if (match[8] !== undefined) {
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[0.9em] text-slate-800 dark:text-slate-200"
        >
          {match[8]}
        </code>
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function SafeMarkdownView({ content, className = '' }: { content: string; className?: string }) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Standalone image line ![alt](url) or ![caption|align=center;width=75](url)
    const standaloneImg = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (standaloneImg) {
      const safeSrc = standaloneImg[2].startsWith('/') || /^https?:\/\//i.test(standaloneImg[2]) ? standaloneImg[2] : '';
      if (safeSrc) {
        const meta = parseImageMeta(standaloneImg[1]);
        blocks.push(
          <figure key={`fig-${i}`} className={`my-4 space-y-1.5 ${IMAGE_WIDTH_CLASS[meta.width]} ${IMAGE_ALIGN_CLASS[meta.align]}`}>
            <img
              src={safeSrc}
              alt={meta.alt || 'Dokumentasi kegiatan'}
              className="w-full max-h-[460px] object-cover rounded-2xl border border-slate-200 dark:border-slate-800"
            />
            {meta.alt && (
              <figcaption className="text-xs text-slate-500 dark:text-slate-400 italic text-center">
                {meta.alt}
              </figcaption>
            )}
          </figure>
        );
      }
      i += 1;
      continue;
    }

    // Standalone safe video embed line [video: Title](url)
    const standaloneVid = trimmed.match(/^\[video:\s*([^\]]*)\]\(([^)\s]+)\)$/i);
    if (standaloneVid) {
      const vidTitle = standaloneVid[1].trim();
      const embed = resolveVideoEmbed(standaloneVid[2]);
      if (embed?.kind === 'video') {
        blocks.push(
          <figure key={`vid-${i}`} className="my-4 space-y-1.5">
            <video
              controls
              preload="metadata"
              src={embed.src}
              className="w-full max-h-[460px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-black"
            />
            {vidTitle && (
              <figcaption className="text-xs text-slate-500 dark:text-slate-400 italic text-center">
                {vidTitle}
              </figcaption>
            )}
          </figure>
        );
      } else if (embed?.kind === 'iframe') {
        blocks.push(
          <figure key={`vid-${i}`} className="my-4 space-y-1.5">
            <div className="aspect-video w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950">
              <iframe
                src={embed.src}
                title={vidTitle || `Video ${embed.provider}`}
                className="w-full h-full border-0"
                sandbox="allow-scripts allow-same-origin allow-presentation"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                loading="lazy"
              />
            </div>
            {vidTitle && (
              <figcaption className="text-xs text-slate-500 dark:text-slate-400 italic text-center">
                {vidTitle}
              </figcaption>
            )}
          </figure>
        );
      } else if (embed?.kind === 'link') {
        blocks.push(
          <div key={`vid-${i}`} className="my-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5 text-xs">
            <a
              href={embed.src}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#0284C7] dark:text-sky-400 underline underline-offset-2"
            >
              {vidTitle || 'Tonton Tautan Video'}
            </a>
          </div>
        );
      }
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|/.test(lines[i + 1].trim())) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-900">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="bg-white/60 dark:bg-slate-950/40">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-slate-700 dark:text-slate-300">
                      {renderInlineMarkdown(row[cIdx] || '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="font-display text-lg font-bold text-slate-900 dark:text-white pt-2">
          {renderInlineMarkdown(trimmed.slice(4))}
        </h3>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${i}`} className="font-display text-xl font-bold text-slate-900 dark:text-white pt-3">
          {renderInlineMarkdown(trimmed.slice(3))}
        </h2>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1-${i}`} className="font-display text-2xl font-bold text-slate-900 dark:text-white pt-3">
          {renderInlineMarkdown(trimmed.slice(2))}
        </h2>
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-3 border-l-4 border-[#0284C7] bg-sky-50/60 dark:bg-sky-950/30 pl-4 pr-3 py-2.5 rounded-r-xl text-slate-700 dark:text-slate-200 italic"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx}>{renderInlineMarkdown(ql)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1.5 text-slate-700 dark:text-slate-300">
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMarkdown(it)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1.5 text-slate-700 dark:text-slate-300">
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMarkdown(it)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (gather consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('> ') &&
      !lines[i].trim().startsWith('|') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^!\[([^\]]*)\]\(([^)\s]+)\)$/.test(lines[i].trim()) &&
      !/^\[video:\s*([^\]]*)\]\(([^)\s]+)\)$/i.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push(
        <p key={`p-${i}`} className="text-slate-700 dark:text-slate-300 leading-relaxed">
          {renderInlineMarkdown(paraLines.join(' '))}
        </p>
      );
    }
  }

  return <div className={`space-y-3 ${className}`}>{blocks}</div>;
}
