//! Shared mailboxes of a Microsoft 365 account: the ones Exchange lists for it (the "automapped"
//! mailboxes Outlook shows beside the user's own). Microsoft has no call for every mailbox a
//! user may open, so a mailbox not listed here is added by its address.

use anyhow::{bail, Result};

const HOST: &str = "outlook.office365.com";

/// The addresses Exchange's Autodiscover lists as the user's other mailboxes (`AlternativeMailbox`
/// entries), asked with the account's mail token. Best effort: an error means "couldn't tell".
pub async fn listed(token: &str, email: &str) -> Result<Vec<String>> {
    let body = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
         <Autodiscover xmlns=\"http://schemas.microsoft.com/exchange/autodiscover/outlook/requestschema/2006\">\
         <Request><EMailAddress>{}</EMailAddress>\
         <AcceptableResponseSchema>http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a</AcceptableResponseSchema>\
         </Request></Autodiscover>",
        email.replace('&', "&amp;").replace('<', "&lt;")
    );
    let auth = format!("Bearer {token}");
    let (status, text) = crate::oauth::https(
        HOST,
        "POST",
        "/autodiscover/autodiscover.xml",
        &[("Authorization", &auth), ("Content-Type", "text/xml; charset=utf-8")],
        &body,
    )
    .await?;
    let found = if (200..300).contains(&status) { parse_listed(&text, email) } else { Vec::new() };
    // What came back, to tell "nothing listed" from "an answer we can't read".
    tracing::info!(
        status,
        found = found.len(),
        alternative_mailboxes = text.matches("<AlternativeMailbox>").count(),
        bytes = text.len(),
        start = %text.chars().take(300).collect::<String>().replace(['\r', '\n'], " "),
        "Exchange's answer about shared mailboxes"
    );
    if !(200..300).contains(&status) {
        bail!("Exchange wouldn't list the mailboxes (HTTP {status})");
    }
    Ok(found)
}

/// The `SmtpAddress` of each `AlternativeMailbox` in an Autodiscover answer, without the user's
/// own address and repeats.
fn parse_listed(xml: &str, own: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for block in xml.split("<AlternativeMailbox>").skip(1) {
        let block = block.split("</AlternativeMailbox>").next().unwrap_or("");
        let Some(addr) = block.split("<SmtpAddress>").nth(1).and_then(|r| r.split("</SmtpAddress>").next()) else { continue };
        let addr = addr.trim().to_ascii_lowercase();
        if addr.contains('@') && !addr.eq_ignore_ascii_case(own) && !out.contains(&addr) {
            out.push(addr);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listed_mailboxes_come_from_the_alternative_ones() {
        let xml = "<Autodiscover><Response><Account><AlternativeMailbox><Type>Delegate</Type><DisplayName>Support</DisplayName>\
                   <SmtpAddress>Support@Contoso.com</SmtpAddress></AlternativeMailbox>\
                   <AlternativeMailbox><Type>Delegate</Type><SmtpAddress>me@contoso.com</SmtpAddress></AlternativeMailbox>\
                   <AlternativeMailbox><SmtpAddress>support@contoso.com</SmtpAddress></AlternativeMailbox>\
                   <AlternativeMailbox><SmtpAddress>sales@contoso.com</SmtpAddress></AlternativeMailbox></Account></Response></Autodiscover>";
        assert_eq!(parse_listed(xml, "me@contoso.com"), ["support@contoso.com", "sales@contoso.com"]);
        assert!(parse_listed("<Autodiscover/>", "me@contoso.com").is_empty());
    }
}
