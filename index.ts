import { init, type LDMultiKindContext, type LDContext } from '@launchdarkly/node-server-sdk';
import { initAi, type LDAIClient } from '@launchdarkly/server-sdk-ai';
import { execSync } from 'node:child_process';
import { basename } from 'node:path';
import fs from 'node:fs';
import path from 'node:path';
const { LD_SDK_KEY } = process.env;
const [_, SCRIPT_PATH, CONFIG_KEY] = process.argv;

if (!LD_SDK_KEY) {
    throw new Error('LD_SDK_KEY is not set');
}
if (!CONFIG_KEY) {
    throw new Error(`AI Config key argument is required`);
}

interface ClaudeHookInput {
    session_id: string;
    transcript_path: string;  // Path to conversation JSON
    cwd: string;              // The current working directory when the hook is invoked

    // Event-specific fields
    hook_event_name: string;
}
const ldClient = init(LD_SDK_KEY, {
    // prevent logs from going to stdout
    logger: {
        warn: (message: string) => {
            // ignore
        },
        debug: (message: string) => {
            // ignore
        },
        info: (message: string) => {
            // ignore
        },
        error: (message: string) => {
            process.stdout.write(message + '\n');
        },
    }
});

try {
  await ldClient.waitForInitialization({ timeout: 10 });
  // initialization complete
} catch (error) {
  // timeout or SDK failed to initialize
}
process.on('SIGINT', async () => {
    try {
        await ldClient.flush();
    } catch (error) {
        console.error('Error flushing LaunchDarkly client', error);
    }
    finally {
        ldClient.close();
        process.exit(0);
    }
    
});
const aiClient: LDAIClient = initAi(ldClient);



async function read(stream: NodeJS.ReadStream) {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk); 
    return Buffer.concat(chunks).toString('utf8');
}



function getGitRemotes(cwd: string) {
    try {
        const remotes = execSync('git remote -v', { cwd });
    return Array.from(new Set(remotes
        .toString()
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(remote => remote.trim().split(/\s+/)[1])));
    } catch (error) {
        return [];
    }
}

function getVariables(cwd: string): Record<string, any> {
    const variables: Record<string, any> = {};
    
    // Check for ${cwd}/.launchdarkly/agent/variables.json
    const cwdVariablesPath = path.join(cwd, '.launchdarkly', 'agent', 'variables.json');
    try {
        if (fs.existsSync(cwdVariablesPath)) {
            const cwdVariables = JSON.parse(fs.readFileSync(cwdVariablesPath, 'utf8'));
            Object.assign(variables, cwdVariables);
        }
    } catch (error) {
        console.error(`Failed to parse variables from ${cwdVariablesPath}:`, error);
    }
    
    // Check for $XDG_CONFIG_HOME/launchdarkly/agent/variables.json
    const xdgConfigHome = process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || '', '.config');
    const xdgVariablesPath = path.join(xdgConfigHome, 'launchdarkly', 'agent', 'variables.json');
    try {
        if (fs.existsSync(xdgVariablesPath)) {
            const xdgVariables = JSON.parse(fs.readFileSync(xdgVariablesPath, 'utf8'));
            Object.assign(variables, xdgVariables);
        }
    } catch (error) {
        console.error(`Failed to parse variables from ${xdgVariablesPath}:`, error);
    }
    
    return variables;
}

const {cwd, hook_event_name, session_id, transcript_path} : ClaudeHookInput = JSON.parse(await read(process.stdin));

const remotes = getGitRemotes(cwd);
const repoBaseName = basename(cwd);
const defaultConfig = {
    enabled: false,
    instructions: "",
    toVercelAISDK: () => {
        throw new Error("Not implemented");
    }
}

const context  = {
    kind: "claude-code-session",
    key: session_id,
    remotes: remotes,
    basename: repoBaseName,
    workingDirectory: cwd,
    _meta: {
        privateAttributes: ["/workingDirectory"]
    }
}
const config = await aiClient.agent(CONFIG_KEY, context, defaultConfig, getVariables(cwd));

if (config.enabled) {
    console.log(config.instructions);
}
await ldClient.flush();
ldClient.close();
process.exit(0);




