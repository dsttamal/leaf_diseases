const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { spawn } = require('child_process');
const { createProxyMiddleware } = require('http-proxy-middleware');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Store Python processes
const pythonProcesses = new Map();

// Function to start Python FastAPI application
function startPythonApp(name, scriptPath, port) {
    console.log(`Starting ${name} on port ${port}...`);
    
    const pythonProcess = spawn('python', [scriptPath], {
        cwd: path.dirname(scriptPath),
        env: { ...process.env, PORT: port.toString() }
    });

    pythonProcess.stdout.on('data', (data) => {
        console.log(`[${name}] ${data.toString()}`);
    });

    pythonProcess.stderr.on('data', (data) => {
        console.error(`[${name}] Error: ${data.toString()}`);
    });

    pythonProcess.on('close', (code) => {
        console.log(`[${name}] Process exited with code ${code}`);
        pythonProcesses.delete(name);
        
        // Restart if crashed
        if (code !== 0) {
            console.log(`[${name}] Restarting in 5 seconds...`);
            setTimeout(() => {
                startPythonApp(name, scriptPath, port);
            }, 5000);
        }
    });

    pythonProcesses.set(name, {
        process: pythonProcess,
        port: port,
        path: scriptPath
    });

    return pythonProcess;
}

// Start Python applications
const FRIEND_PORT = 8001;
const MAIN_PORT = 8002;

// Wait a bit for the server to start, then start Python apps
setTimeout(() => {
    startPythonApp('Friend', path.join(__dirname, 'Friend', 'api.py'), FRIEND_PORT);
    startPythonApp('Main', path.join(__dirname, 'MAIN', 'api.py'), MAIN_PORT);
}, 2000);

// Health check endpoint
app.get('/health', (req, res) => {
    const status = {
        status: 'running',
        timestamp: new Date().toISOString(),
        services: {}
    };

    pythonProcesses.forEach((value, key) => {
        status.services[key] = {
            status: value.process.killed ? 'stopped' : 'running',
            port: value.port,
            pid: value.process.pid
        };
    });

    res.json(status);
});

// Proxy requests to Friend API
app.use('/friend', createProxyMiddleware({
    target: `http://localhost:${FRIEND_PORT}`,
    changeOrigin: true,
    pathRewrite: {
        '^/friend': ''
    },
    onError: (err, req, res) => {
        console.error('Friend API proxy error:', err);
        res.status(503).json({ error: 'Friend API service unavailable' });
    }
}));

// Proxy requests to Main API
app.use('/main', createProxyMiddleware({
    target: `http://localhost:${MAIN_PORT}`,
    changeOrigin: true,
    pathRewrite: {
        '^/main': ''
    },
    onError: (err, req, res) => {
        console.error('Main API proxy error:', err);
        res.status(503).json({ error: 'Main API service unavailable' });
    }
}));

// Default route
app.get('/', (req, res) => {
    res.json({
        message: 'Leaf Disease Detection API Server',
        services: {
            friend: `http://localhost:${PORT}/friend`,
            main: `http://localhost:${PORT}/main`
        },
        health: `http://localhost:${PORT}/health`
    });
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('Received SIGTERM, shutting down gracefully...');
    
    pythonProcesses.forEach((value, key) => {
        console.log(`Stopping ${key}...`);
        value.process.kill('SIGTERM');
    });
    
    setTimeout(() => {
        process.exit(0);
    }, 10000);
});

process.on('SIGINT', () => {
    console.log('Received SIGINT, shutting down gracefully...');
    
    pythonProcesses.forEach((value, key) => {
        console.log(`Stopping ${key}...`);
        value.process.kill('SIGTERM');
    });
    
    setTimeout(() => {
        process.exit(0);
    }, 10000);
});

// Start the server
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/health`);
    console.log(`Friend API: http://localhost:${PORT}/friend`);
    console.log(`Main API: http://localhost:${PORT}/main`);
});

module.exports = app;
