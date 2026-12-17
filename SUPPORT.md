# Getting help with Margin

## Contact

- Questions, bugs and feature requests:
  [GitHub issues](https://github.com/varunikarai/margin/issues). We aim to
  answer within two working days (IST). Issues are public, so leave out
  anything from your site you are not allowed to share.
- Security problems: report them privately with
  [Report a vulnerability](https://github.com/varunikarai/margin/security/advisories/new),
  not in an issue.

When you write, include:

- the work item key (for example `MOC-3`) and what you expected Margin to say;
- the verdict Margin showed, or the message Jira showed when it refused a
  transition;
- for a Rovo or MCP question, the tool you called and what you passed to it.

Please do not send screenshots that show data you are not allowed to share.

## Before you write

Most questions are answered in the install guide,
[apps/forge/INSTALL.md](apps/forge/INSTALL.md):

- **No project or demo items after install.** Setup could not create the
  project. The guide lists the two causes and the fix (§2).
- **An MCP client says Margin's tools are not allowed on this site.** A site
  admin has to turn on *Expose tools to MCP-compatible apps* for Margin, on
  both of its installations (Jira and Confluence), and check them again after accepting an update that adds permissions (§4).
- **The equipment history shows no datasheets.** Datasheet pages are written
  only when Margin is also installed in Confluence on the same site; the rest
  of the history works without it.
- **Jira refused an approval.** That is Margin doing its job: the panel shows
  the limit that was exceeded, the data that is missing, or the approved change
  it conflicts with, and the arithmetic. Change the proposal or add the missing
  design data, save it in the panel, then move the item again.

## What Margin does not do

Margin checks a proposed change against the design data recorded for the
equipment. It does not replace a process hazard analysis, a relief study or
the judgement of a competent engineer, and a PASS is not an approval.
