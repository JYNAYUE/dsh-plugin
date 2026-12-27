/**
 * Host half of the run-continue bundle.
 *
 * The plugin is entirely a Client-side Chat row: it reads durable `turn/end`
 * failures from the Session feed and sends through the already-mounted Session
 * client face. The bundle still needs a Host row so the Loader can mount the
 * package and publish its `dsh.client` artifact.
 */
export function apply() {}
