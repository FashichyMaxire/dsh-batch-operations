import { marked } from 'marked'

function fail(token, message) {
  throw new Error(`用户手册格式不支持（${token.type || '未知token'}）：${message}`)
}

function anchorId(token) {
  const raw = String(token.raw || token.text || '').trim()
  if (token.type === 'paragraph') {
    const match = raw.match(/^<a id="([a-z0-9-]+)"><\/a>$/)
    return match ? match[1] : null
  }
  if (token.type === 'html') {
    const match = raw.match(/^<a id="([a-z0-9-]+)"><\/a>$/)
    return match ? match[1] : null
  }
  return null
}

function inlineText(nodes) {
  return nodes.map((node) => {
    if (node.type === 'text') return node.value
    if (node.type === 'codespan') return node.text
    if (node.type === 'strong' || node.type === 'em' || node.type === 'link') return inlineText(node.children)
    if (node.type === 'br') return '\n'
    return ''
  }).join('')
}

function convertInline(tokens) {
  return tokens.map((token) => {
    if (token.type === 'text') {
      if (Array.isArray(token.tokens)) return { type: 'group', children: convertInline(token.tokens) }
      return { type: 'text', value: token.text ?? token.value ?? '' }
    }
    if (token.type === 'escape') return { type: 'text', value: token.text }
    if (token.type === 'codespan') return { type: 'code', value: token.text }
    if (token.type === 'strong') return { type: 'strong', children: convertInline(token.tokens) }
    if (token.type === 'em') return { type: 'em', children: convertInline(token.tokens) }
    if (token.type === 'br') return { type: 'br' }
    if (token.type === 'link') return { type: 'link', href: token.href, title: token.title || '', children: convertInline(token.tokens) }
    return fail(token, '不支持的文本格式')
  }).flatMap((node) => node.type === 'group' ? node.children : [node])
}

function cellText(cell) {
  return inlineText(convertInline(cell.tokens || []))
}

function blocksText(blocks) {
  return blocks.map((block) => {
    if (block.type === 'paragraph' || block.type === 'quote') return block.inline ? inlineText(block.inline) : block.children ? blocksText(block.children) : ''
    if (block.type === 'list') return block.items.map((item) => blocksText(item.children)).join(' ')
    if (block.type === 'table') return [block.header, ...block.rows].map((row) => row.join(' ')).join(' ')
    if (block.type === 'code') return block.value
    return ''
  }).join(' ').replace(/\s+/g, ' ').trim()
}

function convertBlocks(tokens) {
  const blocks = []
  let pendingAnchor = null
  for (const token of tokens) {
    if (token.type === 'space') continue
    if (token.type === 'html' || token.type === 'paragraph') {
      const anchor = anchorId(token)
      if (anchor) {
        if (pendingAnchor) fail(token, '连续出现多个锚点')
        pendingAnchor = anchor
        continue
      }
      if (token.type === 'html') fail(token, '只允许显式锚点 <a id="…"></a>')
    }
    if (token.type === 'heading') {
      blocks.push({ type: 'heading', level: token.depth, id: pendingAnchor, children: convertInline(token.tokens), plain: inlineText(convertInline(token.tokens)) })
      pendingAnchor = null
      continue
    }
    if (pendingAnchor) fail(token, '锚点后必须紧跟标题')
    if (token.type === 'paragraph' || token.type === 'text') {
      blocks.push({ type: 'paragraph', inline: convertInline(token.tokens || [{ type: 'text', text: token.text }]) })
    } else if (token.type === 'list') {
      blocks.push({
        type: 'list', ordered: Boolean(token.ordered), start: token.start || 1,
        items: token.items.map((item) => ({ children: convertBlocks(item.tokens) })),
      })
    } else if (token.type === 'table') {
      blocks.push({
        type: 'table',
        header: token.header.map(cellText),
        rows: token.rows.map((row) => row.map(cellText)),
      })
    } else if (token.type === 'blockquote') {
      blocks.push({ type: 'quote', children: convertBlocks(token.tokens) })
    } else if (token.type === 'code') {
      blocks.push({ type: 'code', lang: token.lang || '', value: token.text })
    } else if (token.type === 'hr') {
      blocks.push({ type: 'hr' })
    } else {
      fail(token, '不支持的块级格式')
    }
  }
  if (pendingAnchor) throw new Error('用户手册末尾存在未绑定标题的锚点')
  return blocks
}

export function parseManual(markdown) {
  const tokens = marked.lexer(markdown, { gfm: true })
  let title = ''
  const sections = []
  const ids = new Set()
  const links = []
  let intro = []
  let pending = null
  let generated = 0
  for (const token of tokens) {
    if (token.type === 'html' || token.type === 'paragraph') {
      const anchor = anchorId(token)
      if (anchor) {
      if (pending) throw new Error('用户手册存在连续锚点')
      pending = anchor
      if (ids.has(pending)) throw new Error(`用户手册锚点重复：${pending}`)
      ids.add(pending)
      continue
      }
      if (token.type === 'html') fail(token, '只允许显式锚点 <a id="…"></a>')
    }
    if (token.type === 'heading' && token.depth === 1) {
      if (title) throw new Error('用户手册只能有一个一级标题')
      title = inlineText(convertInline(token.tokens))
      continue
    }
    if (token.type === 'heading') {
      const plain = inlineText(convertInline(token.tokens))
      const id = pending || `section-${++generated}`
      if (!pending) {
        if (ids.has(id)) throw new Error(`用户手册锚点重复：${id}`)
        ids.add(id)
      }
      pending = null
      const block = { type: 'heading', level: token.depth, id: null, children: convertInline(token.tokens), plain }
      sections.push({ id, level: token.depth, title: plain, blocks: [...intro, block] })
      intro = []
      continue
    }
    if (token.type === 'space' || token.type === 'hr') continue
    if (pending) throw new Error('用户手册锚点后必须紧跟标题')
    const converted = convertBlocks([token])
    if (sections.length === 0) intro.push(...converted)
    else sections[sections.length - 1].blocks.push(...converted)
  }
  for (const section of sections) {
    for (const node of collectInline(section.blocks)) {
      if (node.type !== 'link') continue
      links.push(node.href)
      if (node.href.startsWith('#') && !ids.has(node.href.slice(1))) throw new Error(`用户手册链接指向不存在的锚点：${node.href}`)
      if (!node.href.startsWith('#') && !/^https?:\/\//.test(node.href)) throw new Error(`用户手册链接协议不受支持：${node.href}`)
    }
    section.plain = `${section.title} ${blocksText(section.blocks)}`
  }
  for (let index = 0; index < sections.length; index += 1) {
    if (sections[index].level !== 2) continue
    const parts = [sections[index].plain]
    for (let child = index + 1; child < sections.length && sections[child].level > 2; child += 1) parts.push(sections[child].plain)
    sections[index].plain = parts.join(' ')
  }
  if (!title || sections.length === 0) throw new Error('用户手册为空或缺少章节')
  if (intro.length) throw new Error('用户手册末尾存在无章节的正文')
  return { title, sections, links }
}

function collectInline(blocks) {
  const nodes = []
  function walkInline(inline) {
    for (const node of inline || []) {
      nodes.push(node)
      if (node.children) walkInline(node.children)
    }
  }
  for (const block of blocks) {
    if (block.inline) walkInline(block.inline)
    if (block.children) nodes.push(...collectInline(block.children))
    if (block.type === 'list') for (const item of block.items) nodes.push(...collectInline(item.children))
  }
  return nodes
}
