import { describe, expect, it } from 'vitest'
import { translateText } from '../src/locale'

describe('application language', () => {
  it('translates known interface strings and leaves user content unchanged', () => {
    expect(translateText('Settings','hi')).toBe('सेटिंग्स')
    expect(translateText('Vedha Mobiles Custom','hi')).toBe('Vedha Mobiles Custom')
    expect(translateText('Settings','en')).toBe('Settings')
  })
})
