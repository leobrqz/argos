import { useEffect } from 'react'
import { maskHandles } from './privacy'

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA'])
const ATTRIBUTES = ['placeholder', 'title'] as const
const SPLIT_MASK = '████████'

type TextOriginal = { original: string; masked: string }

function shouldSkipText(node: Text): boolean {
  const parent = node.parentElement
  if (!parent) return true
  if (SKIP_TAGS.has(parent.tagName)) return true
  return Boolean(parent.closest('[data-privacy-ignore]'))
}

function maskTextNode(node: Text, originals: Map<Text, TextOriginal>): void {
  const value = node.nodeValue ?? ''
  const avatar = node.parentElement?.getAttribute('class')?.includes('avatar')
  if (avatar && value.trim()) {
    const masked = '█'
    originals.set(node, { original: value, masked })
    node.nodeValue = masked
    return
  }
  if (!value.includes('@')) return
  const masked = maskHandles(value)
  if (masked === value) return
  originals.set(node, { original: value, masked })
  node.nodeValue = masked
}

function maskSplitHandle(node: Text, originals: Map<Text, TextOriginal>): void {
  const value = node.nodeValue ?? ''
  if (!value.endsWith('@')) return
  const next = node.nextSibling
  if (!next || next.nodeType !== Node.TEXT_NODE) return
  const nextNode = next as Text
  const nextValue = nextNode.nodeValue ?? ''
  const match = /^[A-Za-z0-9._]+/.exec(nextValue)
  if (!match) return
  const masked = `${SPLIT_MASK}${nextValue.slice(match[0].length)}`
  if (masked === nextValue) return
  originals.set(nextNode, { original: nextValue, masked })
  nextNode.nodeValue = masked
}

function maskAttributes(element: Element, originals: Map<Element, Record<string, string>>): void {
  let stored = originals.get(element)
  for (const attribute of ATTRIBUTES) {
    const value = element.getAttribute(attribute)
    if (!value?.includes('@')) continue
    const masked = maskHandles(value)
    if (masked === value) continue
    if (!stored) {
      stored = {}
      originals.set(element, stored)
    }
    if (!(attribute in stored)) stored[attribute] = value
    element.setAttribute(attribute, masked)
  }
}

function maskInputValue(element: Element): void {
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement)) return
  if (element instanceof HTMLInputElement && element.type === 'password') return
  const containsHandle = (element.hasAttribute('data-privacy-handle') && element.value.trim().length > 0) || /@[A-Za-z0-9._]/.test(element.value)
  element.classList.toggle('privacy-sensitive-input', containsHandle)
}

function scan(root: Node, textOriginals: Map<Text, TextOriginal>, attributeOriginals: Map<Element, Record<string, string>>): void {
  if (root instanceof Element) maskAttributes(root, attributeOriginals)
  const elements = root instanceof Element
    ? [root, ...root.querySelectorAll('*')]
    : []
  for (const element of elements) {
    maskAttributes(element, attributeOriginals)
    maskInputValue(element)
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return shouldSkipText(node as Text) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    },
  })
  let node = walker.nextNode()
  while (node) {
    maskTextNode(node as Text, textOriginals)
    maskSplitHandle(node as Text, textOriginals)
    node = walker.nextNode()
  }
}

export function PrivacyMasker({ active }: { active: boolean }) {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const textOriginals = new Map<Text, TextOriginal>()
    const attributeOriginals = new Map<Element, Record<string, string>>()
    let frame = 0

    const apply = () => {
      if (!document.body) return
      scan(document.body, textOriginals, attributeOriginals)
      for (const element of document.querySelectorAll('input, textarea')) maskInputValue(element)
    }

    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        apply()
      })
    }

    const updateInputs = () => {
      for (const element of document.querySelectorAll('input, textarea')) maskInputValue(element)
    }

    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') {
          const value = record.target.nodeValue ?? ''
          if (!value.includes('@') || maskHandles(value) === value) continue
          schedule()
          return
        }
        schedule()
        return
      }
    })

    apply()
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTRIBUTES],
    })
    document.addEventListener('input', updateInputs, true)
    document.addEventListener('change', updateInputs, true)

    return () => {
      observer.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
      document.removeEventListener('input', updateInputs, true)
      document.removeEventListener('change', updateInputs, true)
      for (const element of document.querySelectorAll('.privacy-sensitive-input')) {
        element.classList.remove('privacy-sensitive-input')
      }
      for (const [node, entry] of textOriginals) {
        if (node.nodeValue === entry.masked) node.nodeValue = entry.original
      }
      for (const [element, attributes] of attributeOriginals) {
        for (const [attribute, original] of Object.entries(attributes)) {
          if (element.getAttribute(attribute) === maskHandles(original)) element.setAttribute(attribute, original)
        }
      }
    }
  }, [active])

  return null
}
