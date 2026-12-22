# Agents and workflows

Use **Agents** on web or desktop to save reusable profiles for a project, provider instance, and preferred model. On mobile, open the **Agents** tab. Profiles are stored by the connected environment and can be archived, restored, duplicated, or transferred as JSON with their workflow definitions.

## Start a chat from a profile

Choose **Open chat** on an active profile. LMCS opens a new conversation in the profile's project, or the environment's first project when the profile has no project selected. If the configured project is no longer available, choose a project in the profile before starting the chat.

The preferred provider and model are selected only when that provider is enabled and the environment advertises the model. Otherwise, LMCS keeps the environment's current selection and explains that the preference was unavailable.

Profile instructions are saved with the profile, but are not yet attached to the provider turn. They do not currently change how the chat responds.

## Define workflows

Use **Workflows** to save an ordered set of tasks and choose an agent for each step. You can edit, reorder, duplicate, archive, restore, or delete definitions. An agent used by a workflow cannot be deleted until the workflow no longer references it; archiving the agent keeps the definition intact.

Workflows are definitions only at this stage. LMCS does not start or pause workflow steps or keep execution history yet. Importing or exporting a configuration transfers profiles and workflow definitions; it does not execute imported content.

## Move a configuration

Choose **Export** to save the profiles and workflows as a JSON file. Use **Import** in another environment to add them. Existing IDs are remapped, workflow references are updated, and references to projects that do not exist in the destination are cleared so the profile can use that environment's default project. Imports over 5 MB or with invalid references are rejected.
