/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Attachment } from '../../../shared/types'
import { composerDrafts, draftOf, type ComposerDraftAction, type ComposerDrafts } from './Composer'

const attachment = (name: string): Attachment => ({ name, path: `/uploads/${name}`, mime: 'text/plain', size: 42 })

/** Runs the composer's draft transitions in order, as the component would. */
function apply(...actions: ComposerDraftAction[]): ComposerDrafts {
  let drafts: ComposerDrafts = new Map()
  for (const action of actions) drafts = composerDrafts(drafts, action)
  return drafts
}

test('a draft is kept per conversation and is there again when its conversation comes back', () => {
  const notes = attachment('notes.txt')
  const drafts = apply(
    { type: 'text', id: 'dm-ana', text: 'Ana, revise o deploy' },
    { type: 'add-attachments', id: 'dm-ana', attachments: [notes] },
    // Switching to another conversation and typing there must not touch the first draft.
    { type: 'text', id: 'group-core', text: 'Bom dia, time' },
  )

  assert.deepEqual(draftOf(drafts, 'dm-ana'), { text: 'Ana, revise o deploy', attachments: [notes] }, 'text and attachment survive the switch')
  assert.deepEqual(draftOf(drafts, 'group-core'), { text: 'Bom dia, time', attachments: [] }, 'the other conversation has its own text')
  assert.deepEqual(draftOf(drafts, 'dm-other'), { text: '', attachments: [] }, 'a conversation never visited opens with an empty composer')
})

test('a successful send clears the sent conversation and leaves the other drafts alone', () => {
  const drafts = apply(
    { type: 'text', id: 'dm-ana', text: 'enviar isto' },
    { type: 'add-attachments', id: 'dm-ana', attachments: [attachment('brief.txt')] },
    { type: 'text', id: 'group-core', text: 'rascunho intacto' },
    { type: 'sent', id: 'dm-ana' },
  )

  assert.deepEqual(draftOf(drafts, 'dm-ana'), { text: '', attachments: [] }, 'nothing is restored after the send')
  assert.deepEqual(draftOf(drafts, 'group-core'), { text: 'rascunho intacto', attachments: [] }, 'other conversations keep their drafts')
})

test('Escape cancels the draft in the active conversation only', () => {
  const drafts = apply(
    { type: 'text', id: 'dm-ana', text: 'não enviar' },
    { type: 'text', id: 'group-core', text: 'continuar depois' },
    { type: 'cancel', id: 'dm-ana' },
  )

  assert.deepEqual(draftOf(drafts, 'dm-ana'), { text: '', attachments: [] }, 'the cancelled draft is gone')
  assert.deepEqual(draftOf(drafts, 'group-core'), { text: 'continuar depois', attachments: [] }, 'the other draft was not cancelled with it')
})

test('erasing the text forgets the draft instead of keeping an empty entry', () => {
  const drafts = apply({ type: 'text', id: 'dm-ana', text: 'some' }, { type: 'text', id: 'dm-ana', text: '' })

  assert.equal(drafts.has('dm-ana'), false)
})
