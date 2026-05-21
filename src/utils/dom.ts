/**
 * DOM Utilities — helpers for working with WhatsApp's DOM.
 */

/** Wait for an element to appear in the DOM */
export function waitForElement(
  selector: string,
  timeout = 10000,
  root: ParentNode = document,
): Promise<Element> {
  return new Promise((resolve, reject) => {
    const existing = root.querySelector(selector)
    if (existing) {
      resolve(existing)
      return
    }

    const observer = new MutationObserver(() => {
      const el = root.querySelector(selector)
      if (el) {
        observer.disconnect()
        clearTimeout(timer)
        resolve(el)
      }
    })

    const timer = setTimeout(() => {
      observer.disconnect()
      reject(new Error(`waitForElement: "${selector}" not found within ${timeout}ms`))
    }, timeout)

    observer.observe(root as Node, { childList: true, subtree: true })
  })
}

/** Check if an element is visible in the viewport */
export function isVisible(element: Element): boolean {
  const rect = element.getBoundingClientRect()
  const style = window.getComputedStyle(element)
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    style.opacity !== "0" &&
    rect.width > 0 &&
    rect.height > 0
  )
}

/** Deep querySelector that traverses shadow DOMs */
export function querySelectorDeep(
  root: ParentNode,
  selector: string,
): Element | null {
  const result = root.querySelector(selector)
  if (result) return result

  const allElements = root.querySelectorAll("*")
  for (const el of allElements) {
    if (el.shadowRoot) {
      const found = querySelectorDeep(el.shadowRoot, selector)
      if (found) return found
    }
  }
  return null
}
