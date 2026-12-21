import { describe, expect, it } from 'vitest'
import {
  greetingFirstName,
  looksLikePhoneName,
  sanitizeGreetingParam,
} from './greeting-name'

describe('greetingFirstName', () => {
  it('uses the first real name', () => {
    expect(greetingFirstName('Suhana', '918238360929')).toBe('Suhana')
    expect(greetingFirstName('Saba Khan', '918919249372')).toBe('Saba')
  })

  it('never greets with a phone number', () => {
    expect(greetingFirstName('8320464258', '918320464258')).toBe('ji')
    expect(greetingFirstName('918320464258', '918320464258')).toBe('ji')
    expect(greetingFirstName('+91 83204 64258', '918320464258')).toBe('ji')
    expect(looksLikePhoneName('8320464258', '918320464258')).toBe(true)
  })

  it('falls back when the CRM stored Customer / empty', () => {
    expect(greetingFirstName('', '9198')).toBe('ji')
    expect(greetingFirstName('Customer', null)).toBe('ji')
    expect(greetingFirstName('Shopify Customer', null)).toBe('ji')
  })

  it('rewrites a phone-like template param', () => {
    expect(sanitizeGreetingParam('8320464258', '918320464258')).toBe('ji')
    expect(sanitizeGreetingParam('Suhana', '918238360929')).toBe('Suhana')
  })
})
