import { api } from '../api';
import { coreSetting } from './settings';

// Choices in Settings › General › Privacy that the core keeps and enforces (its `settings`
// table), mirrored here so every window follows a change at once (lib/settings.ts).

/** "Always load…" can cover everyone at a sender's domain. Off unless turned on: where the
 *  mail server doesn't check who mail is from, someone pretending to be from that domain could
 *  then see when their message is opened. */
export const [domainRules, setDomainRules] = coreSetting('domainRules', false, api.domainRules, api.setDomainRules);

/** A picture that only loads over plain http may be fetched that way (`rescueHttpImages`), its
 *  address visible on the network. On unless turned off. */
export const [httpPictures, setHttpPictures] = coreSetting('httpPictures', true, api.httpPictures, api.setHttpPictures);

/** Search reads the text in attachments (PDFs, plain-text files) on this computer. Off unless
 *  turned on: it grows the index, and a PDF reader then runs on what senders send. */
export const [attachmentSearch, setAttachmentSearch] = coreSetting('attachmentSearch', false, api.attachmentSearch, api.setAttachmentSearch);
