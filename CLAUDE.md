# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

AI Tab Grouper is a Chrome extension that automatically groups browser tabs into logical categories using Claude AI. The extension uses a simplified two-step process: first getting content summaries for each tab, then using Claude Sonnet 4 to group all tabs based on those summaries.

## Development Commands

### Building and Packaging
- `npm run build` or `npm run zip` - Creates a distributable ZIP file for the Chrome Web Store
- The ZIP excludes node_modules, git files, and package files

### Testing
- Manual testing only - load the extension in Chrome Developer mode (chrome://extensions/)
- `npm test` shows instructions for manual testing
- No automated test framework is configured

## Architecture Overview

### Core Components
- **manifest.json** - Extension configuration with permissions for tabs, tabGroups, and Anthropic API
- **background.js** - Service worker handling tab analysis, Claude API communication, and tab grouping logic
- **popup.html/js** - Extension popup interface with buttons for smart grouping and full regrouping
- **options.html/js** - Settings page for configuring Claude API key with secure storage support

### Key Features
- **Smart Grouping** - Incremental grouping of new tabs while preserving existing groups
- **Full Regrouping** - Complete reorganization of all tabs into fresh categories
- **Two-Step Process** - Parallel batch summarization followed by single grouping decision
- **Universal Content Analysis** - Every tab gets scraped and summarized uniformly
- **Tool-Based Priority** - Claude prioritizes grouping by tools/platforms when detected
- **Session Management** - Tracks grouped tabs using chrome.storage.session to avoid re-processing
- **State Persistence** - Popup retains grouping progress when closed and reopened during processing
- **Live Diagnostics** - Real-time progress tracking with detailed analysis results
- **Stop Processing** - User can cancel long-running operations with stop button
- **API Key Management** - Secure storage with fallback to local storage

### Simplified Data Flow
1. User clicks grouping button in popup
2. Popup sends message to background service worker
3. Background script queries all tabs and filters out chrome:// URLs
4. **Step 1 - Content Summarization**: For batches of 10 tabs in parallel:
   - Extract comprehensive page content via multi-strategy web scraping
   - Content sources: meta tags, article paragraphs, page headings, URL analysis
   - Send enriched tab context to Claude 3.5 Haiku for accurate content summaries
   - Build enriched tab data with summaries
5. **Step 2 - Single Grouping Call**:
   - Send all tab data (ID, title, URL, summary) to Claude in one request
   - Claude applies tool-based and topic-based grouping rules with full context
   - Returns JSON with final grouping decisions
6. Background script creates/updates Chrome tab groups with colors
7. Session storage updated to track processed tabs

### Storage Strategy
- **chrome.storage.secure** - Primary storage for API keys (with local storage fallback)
- **chrome.storage.session** - Tracks which tabs have been grouped for incremental processing
- **chrome.storage.local** - API key fallback + grouping state persistence with diagnostics history

### API Integration
- Uses Claude 3.5 Haiku for fast tab summaries (claude-3-5-haiku-20241022)
- Uses Claude Sonnet 4 for final intelligent grouping (claude-sonnet-4-20250514)
- **Parallel Processing**: 10 simultaneous API calls for summaries per batch
- Two-phase API usage: batched summaries + single grouping call
- AbortController support for canceling long-running operations
- Simple JSON parsing for clean responses
- Supports adding tabs to existing groups vs creating new groups

## Development Notes

### Chrome Extension Structure
- Manifest V3 extension with service worker background script
- Requires tabs, tabGroups, activeTab, storage, and scripting permissions
- Host permissions for api.anthropic.com and all HTTP/HTTPS sites (for content scraping)

### Simplified Grouping Logic

#### Two-Step Process
1. **Content Summarization**: Every tab gets comprehensive analysis:
   - Multi-strategy web scraping: meta tags → article content → headings → URL analysis
   - Robust content extraction with multiple fallback strategies
   - Claude 3.5 Haiku API call for fast, accurate content summary

2. **Single Grouping Decision**: Claude receives all summaries and applies:
   - Tool-based grouping priority (when multiple tabs from same platform)
   - Topic-based grouping for articles/tutorials
   - Logical categorization based on content summaries

#### Supported Tool Categories
Claude is guided to recognize and group these tool types:
- **Development**: GitHub, GitLab, Jira, Confluence
- **Cloud Platforms**: AWS, Azure, Salesforce, Snowflake
- **AI/ML**: OpenAI, Claude, Google Gemini
- **Productivity**: Slack, Teams, Zoom, Notion, Figma
- **Google Workspace**: Docs, Sheets, Slides, Drive
- **Project Management**: Linear, Asana, Trello, Monday.com

### Error Handling
- Graceful degradation when API calls fail
- Tab validation before grouping operations
- Session cleanup when all tab groups are removed

### UI Patterns
- Dynamic button text showing tab counts
- Status indicators with loading, success, and error states
- Live diagnostics panel showing real-time analysis progress
- Stop button appears during processing, replaces normal buttons
- State restoration when popup is reopened during active grouping
- Auto-closing popup after successful operations

### State Persistence Implementation
- **Background Script**: Maintains grouping state with isActive flag and diagnostics array
- **Popup Restoration**: Automatically restores UI state and progress when reopened during processing
- **Progress Tracking**: All diagnostic messages persist in chrome.storage.local for seamless UX
- **Clean Completion**: State is cleared on both successful completion and error scenarios

### Security Notes
- All API keys stored securely in Chrome storage
- No hardcoded credentials in source code
- Test files require environment variables for API keys
- Extension only accesses necessary browser permissions