/**
 * The signed-in person in server and API tests whose fixtures name one id as the owner of the data: that id is the
 * workspace (`workspaceId`, `owner_id`), and the person signing the requests (`userId`, `X-Embel-Account`) is this
 * different id. Since part 3 of workspaces a workspace's id is not its owner's account id, so code that mixes up the
 * person and the workspace must fail these tests (docs/workspaces.md, "Tests use random ids").
 */
export const SIGNED_IN_PERSON = "5e1f0e5e-7a11-4c0e-8d1e-0000000a11ce";
