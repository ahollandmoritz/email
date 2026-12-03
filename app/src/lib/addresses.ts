import type { Addr } from '../api';
import { localSetting, offUnlessOn, onUnlessOff } from './settings';

// Settings › General › Appearance › Addresses: whether a message's header shows the address
// after a person's name, for the sender and for the recipients (To, Cc, Bcc). Someone with no
// name shows their address either way. The address is always in their tooltip and menu.

/** The sender's address after their name ("Sarah Chen <sarah@…>"): on unless turned off. */
export const [showSenderAddress, setShowSenderAddress] = localSetting('ui.showSenderAddress', onUnlessOff);
/** Each recipient's address after their name: off unless turned on (names alone). */
export const [showRecipientAddresses, setShowRecipientAddresses] = localSetting('ui.showRecipientAddresses', offUnlessOn);

/** A recipient as the header shows them: their name (with the address when that's on), else
 *  their address. */
export function recipientLabel(a: Addr): string {
  if (!a.name) return a.addr;
  return showRecipientAddresses() ? `${a.name} <${a.addr}>` : a.name;
}
