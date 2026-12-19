# Local and API models

Use the built-in **LMCS Agent (Local / API)** provider to connect an inference server or a hosted API without installing a provider CLI.

## Configure an endpoint

Open **Settings > Providers**, select **LMCS Agent (Local / API)**, and configure the provider instance:

1. Enter the **API endpoint**. Use the base URL reachable from the machine running the LMCS environment.
2. Add an **API key** when the endpoint requires one. Leave it empty for local servers without authentication.
3. Enter the **Model ID** reported by the endpoint's `/v1/models` route, or use the ID listed after refreshing models.
4. Choose **OpenAI-compatible** or **Anthropic Messages**, according to the API format your server supports.
5. Enable the provider and choose **Test connection** to check the endpoint and refresh its model list.

The endpoint is contacted by the LMCS environment server. For example, `localhost` refers to the machine or container running that server, not necessarily the browser or phone you're using.

## Endpoint examples

| Service   | Example base URL              | Notes                                                                                 |
| --------- | ----------------------------- | ------------------------------------------------------------------------------------- |
| llama.cpp | `http://localhost:8080/v1`    | Supports OpenAI-compatible and Anthropic Messages formats when enabled by the server. |
| Ollama    | `http://localhost:11434/v1`   | Use the OpenAI-compatible format.                                                     |
| vLLM      | `http://localhost:8000/v1`    | Use the API format enabled by the server.                                             |
| LM Studio | `http://localhost:1234/v1`    | Use the OpenAI-compatible format.                                                     |
| DeepSeek  | `https://api.deepseek.com/v1` | Enter your API key and a model ID available to your account.                          |

Use the endpoint and port configured in your server. A local server running in Docker may need a container-reachable host address instead of `localhost`.

## Select a model

After the connection check, choose an available model in the thread model picker. If the endpoint does not implement `/v1/models`, enter its model ID in provider settings; configured IDs remain selectable even when automatic model listing is unavailable.

Model capabilities such as image input depend on the selected model and the inference server. Mobile can select models, but provider endpoints and credentials are configured in web or desktop settings.

## Troubleshooting

- **Connection failed:** Check that the endpoint is reachable from the LMCS environment machine and that its server is running.
- **Authentication failed:** Verify the API key in that provider instance.
- **No models found:** Confirm the model-listing route is available or enter the model ID manually.
- **Requests fail after a successful check:** Confirm the API format and model ID match the server configuration.
