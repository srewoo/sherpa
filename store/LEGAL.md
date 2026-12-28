# Indexing other companies' help sites: what I found

_Checked 26 December 2026. Written by an AI from public sources. It is not legal
advice, and nobody qualified has reviewed it. Use it to brief a lawyer._

## In short

- **Indexing your own company's documentation:** little risk.
- **Indexing a vendor's public help site for your own use:** probably tolerated,
  not clearly permitted. It depends on that vendor's terms.
- **Indexing a help site you must log in to read:** the risky case, and also the
  one Sherpa is best at. Logging in usually means you accepted a contract, and
  contracts are where scrapers have lost.
- **Publishing the copied text:** the clearest problem. This repository did that
  until this change. See "Do now".

## What the terms say

| Site | Finding | Source |
|---|---|---|
| eGain | Copying any of the site needs prior written permission, except saving or printing unaltered documents to learn about its products | [Terms of use](https://www.egain.com/terms-of-use/), read through a search summary because the page refused a direct request |
| Gong | Customers may not "reproduce, duplicate, copy all or any part of the Services", nor make them available to others. Whether that covers the help site is unclear | [Terms](https://www.gong.io/legal/terms-and-conditions), section 1.4 |
| Mindtickle | No clause on copying the help site found. The acceptable use policy bans circumventing the service and unauthorised access to its data | [Policy](https://www.mindtickle.com/legal/acceptable-use-policy/) |

As checked, robots.txt permits crawling on Gong's site and on Mindtickle's
articles; eGain's site has none. That shows no technical objection. It is not a
licence.

## What the courts have said (United States)

From secondary sources, mostly summaries by scraping vendors, not the rulings:

- **hiQ v. LinkedIn.** Reading public pages was held unlikely to be hacking under
  the CFAA. hiQ still lost on breach of contract and ended with a $500,000
  consent judgment and an order to delete what it had collected.
- **Meta v. Bright Data (2024).** Bright Data won because it collected while
  logged out, so Meta's terms did not reach it.

The dividing line in both is being logged in. Sherpa crawls as the logged-in
user, which puts gated sites on the wrong side of it.

In the EU, text and data mining of lawfully accessible work is allowed unless the
owner opts out in a machine-readable way. Sherpa now honours one such opt-out.

## Chrome Web Store rules

From the [program policies](https://developer.chrome.com/docs/webstore/program-policies/policies):

- Extensions must not "facilitate unauthorized access to content on websites,
  such as circumventing paywalls or login restrictions", nor enable unauthorised
  download of copyrighted content. Sherpa uses only access the user already has;
  say so in the listing.
- The user-data rules apply to scraped content too: use it only for the
  extension's single purpose.

## What Sherpa does about it

- Asks the user to confirm they are allowed to copy a site before indexing it.
- Obeys robots.txt, `Crawl-delay`, `noindex` and the `tdm-reservation` opt-out.
- One request a second by default, and stops when a site pushes back.
- Keeps everything on the user's device.

## Do now

1. **Remove the copied help centres from Git history.** They are no longer in the
   current files, but earlier commits of this public repository still contain
   most of the eGain, Gong and Mindtickle help sites. Making the repository
   private is the quick fix; rewriting history is the thorough one.
2. If you work for one of these companies, check your employer's rules on using
   its content in a personal project.

## Ask a lawyer

1. Does a user copying a gated help site for their own use breach typical SaaS
   terms, and could the publisher of the tool be liable for encouraging it?
2. Is the confirmation checkbox enough, or are terms of use for Sherpa needed?
3. Exporting an index lets one user hand a copy to another. Should that be
   limited to a user's own documentation?
4. With a user's own API key, passages go to OpenAI, Anthropic or Google. Does
   that change the answer to question 1?
