# Requirements Document

## Introduction

NoKey lets any open agentic website run its own agents on an open model in the visitor's browser, with no API key, no server and no cost per message. This feature makes NoKey's answers trustworthy on any such site. An answer may leave something out, but it must not be wrong and must not drift off the question.

With every answer coming from the Qwen3 1.7B model alone, 5 of 8 test questions on the Cơm Tấm Cô Ba demo came out right. The model failed questions that need a filter or a comparison, such as "which dishes are not spicy" and "which dish is cheapest", and once repeated an earlier answer for a new question.

The feature follows the idea agreed for NoKey:

- No answer is written for a particular question or site. Every reply comes from the model, from the site's own tools, or from a NoKey mechanism that works on any site's data.
- The model understands a site through what the site publishes for agents: its instructions, its tools and the data those tools return.
- The model reads the question and decides what to look up. Code does the filtering, sorting and checking, which a 1.7B model does badly.

The feature also measures the result on four sites, three of them written by the challenge's authors rather than by this project. It reorganizes NoKey, the demo site's page code and the test tools into a conventional layout.

Rules for the measurement, which are process rather than system behavior:

- The held-out questions are never used to tune NoKey. A held-out failure is reported as it is. If it leads to a change, a new held-out set replaces the old one.
- The demo site's examples for NoKey contain none of the test questions.

Out of scope:

- Phones and browsers without WebGPU.
- Models with a download of 1 GB or more.
- Calls between partner sites, and questions that hand off to a partner.
- The NoKey Home hub and Cross-Origin Storage tests.

## Glossary

- **NoKey**: The reusable library in `nokey/` that answers the Runtime's model requests with the Model, in the visitor's browser.
- **Runtime**: The agentify-website browser runtime that runs a site's agent network and sends its model requests to the site's model router.
- **Model**: The open model NoKey runs: Qwen3 1.7B by default, or Qwen3 0.6B on weaker devices.
- **Visitor**: A person who uses a site's chat.
- **Turn**: One Visitor message and every model step until the reply to it.
- **Site_Data**: The records a site returns in its tool results, or gives NoKey to read ahead.
- **Data_Index**: The lists of records NoKey finds in the Site_Data of the current conversation.
- **Record_Name**: The value of a record's name field, or of its title, label or id field when it has no name.
- **Lookup_Tool**: NoKey's own tool, `nokey_lookup`, which filters, sorts and limits the records of one Data_Index list. The Runtime never sees it.
- **Reply_Check**: The NoKey step that checks a reply against the Site_Data before the Visitor sees it.
- **Money_Amount**: A number written with a currency sign or code, such as "45.000 ₫", "$12.50" or "20 EUR".
- **Progress_Event**: The `nokey:progress` window event NoKey sends while the Model works.
- **Drop_In_Installer**: The module `nokey/boot.js`, which installs NoKey with default options when a page loads it.
- **Demo_Site**: Cơm Tấm Cô Ba, the agentified site in `com-tam_agentified/`.
- **Example_Sites**: Tidewhistle Guesthouse, Marrow Point Harbor Tours and Little Oven Pizza, the agentified examples in the challenge repository.
- **Evaluation_Harness**: The tool in `eval/` that prepares sites, asks a Question_Set in Chrome and scores the replies.
- **Question_Set**: The fixed questions for one site, each with its expected facts.
- **Dev_Set**: The part of a Question_Set used while improving NoKey.
- **Held_Out_Set**: The part of a Question_Set run only for reports, never used to tune NoKey.
- **Score**: The Evaluation_Harness's grade for one reply: Correct, Incomplete, Wrong or Off_Topic.
- **Reference_Laptop**: An ASUS TUF F15 with an NVIDIA RTX 3050 Laptop GPU (4 GB) and 16 GB of memory, running Chrome, plugged in, with no other program using the GPU.
- **Conformance_Check**: The challenge's Stage 1 check, `conformance/check_site.mjs`.
- **Repository**: This project's git repository.
- **Deploy_Workflow**: The GitHub Actions workflow that tests the Repository and publishes the Demo_Site.

## Requirements

### Requirement 1: Answers come only from the Model, the site and generic mechanisms

**User Story:** As the NoKey developer, I want every reply to come from the Model, the site's tools or a NoKey mechanism that works on any site, so that NoKey's results show what it does on a site nobody prepared for it.

#### Acceptance Criteria

1. THE NoKey SHALL contain no rule that maps the wording of a Visitor message to a prepared reply.
2. THE Demo_Site SHALL answer no Visitor message with its own code.
3. THE Demo_Site SHALL send each suggested question in its chat to the Runtime as a Visitor message.
4. THE Demo_Site SHALL publish its menu as one record per item, with the item's fields, and with no list named after a Visitor question.
5. IF an example that a site gives NoKey contains the text of a Question_Set question, THEN THE Evaluation_Harness SHALL mark the run invalid and name the example.

### Requirement 2: Adding NoKey to any site

**User Story:** As a site owner, I want to add NoKey without changing my agents or my page code, so that my visitors can use my assistant with no API key.

#### Acceptance Criteria

1. WHEN a page loads the Drop_In_Installer before its own scripts, THE Drop_In_Installer SHALL install NoKey with default options before the Runtime starts.
2. WHILE NoKey runs with default options, THE NoKey SHALL answer each request from the system prompt, the tools and the tool results in that request.
3. THE NoKey SHALL work with the Runtime's files unchanged.
4. THE Evaluation_Harness SHALL prepare each Example_Site in a working copy, leaving the challenge repository's files unchanged.
5. WHEN the Evaluation_Harness prepares an Example_Site, THE Evaluation_Harness SHALL add NoKey's files and change only the manifest's model router and the page's script tags.

### Requirement 3: Looking up the site's data

**User Story:** As a Visitor, I want questions such as "which dishes are not spicy" or "which room is cheapest" answered from the site's data, so that the answer names the right items.

#### Acceptance Criteria

1. WHEN a tool result in a request contains a list of records, THE NoKey SHALL add that list to the Data_Index.
2. WHERE a site gives NoKey facts to read ahead, THE NoKey SHALL add the lists in those facts to the Data_Index before the first Visitor message.
3. WHILE the Data_Index holds at least one list, THE NoKey SHALL offer the Lookup_Tool to the Model.
4. WHEN the Model calls the Lookup_Tool, THE NoKey SHALL give the Model the records that match the call, in the same Turn.
5. THE NoKey SHALL keep Lookup_Tool calls and their results out of the responses it sends to the Runtime.
6. THE Lookup_Tool SHALL keep only the records that pass every filter of a call, each filter testing one field for equality, inequality, containing a text, not containing a text, or being at least or at most a number.
7. WHEN a lookup call names a number field to sort by, THE Lookup_Tool SHALL order the records by that field, smallest first unless the call asks for largest first.
8. WHEN a lookup call gives a row limit above zero, THE Lookup_Tool SHALL return at most that many records, apart from records tied with the last one.
9. WHEN records after the row limit have the same sort value as the last record within it, THE Lookup_Tool SHALL return those tied records too.
10. THE Lookup_Tool SHALL read a Money_Amount, or a number written with thousands separators, as the number it stands for.
11. WHEN a text field holds a Money_Amount in at least 80 percent of a list's records, THE NoKey SHALL give that list one number field for each of the first three amounts in that text.
12. IF a lookup call names a list or a field that the Data_Index does not hold, THEN THE Lookup_Tool SHALL return an error that names the lists or fields it holds.
13. IF no record passes a lookup call's filters, THEN THE Lookup_Tool SHALL return no records and tell the Model to say that none match.
14. WHILE a conversation goes on, THE NoKey SHALL keep the system prompt's text unchanged as the Data_Index grows, so that the Model reuses its cache.

### Requirement 4: Checking replies against the site's data

**User Story:** As a Visitor, I want NoKey to stop replies that name the wrong items or state the wrong prices, so that what I read is right or clearly marked as unconfirmed.

#### Acceptance Criteria

1. WHEN the Model replies after a lookup in the same Turn, THE Reply_Check SHALL find every Record_Name from the Data_Index that the reply mentions.
2. IF a reply after a lookup mentions a Record_Name that the lookup did not return, THEN THE NoKey SHALL replace the reply with a list of the records the lookup returned.
3. WHEN the Model writes a reply, THE Reply_Check SHALL compare each Money_Amount in the reply with the Site_Data and the Visitor messages of the conversation.
4. IF a Money_Amount is on the same line as exactly one Record_Name and equals no number value of any record with that Record_Name, THEN THE Reply_Check SHALL mark the amount as wrong.
5. IF a Money_Amount appears in no Site_Data and no Visitor message of the conversation, THEN THE Reply_Check SHALL mark the amount as wrong.
6. IF a reply has an amount marked wrong, THEN THE NoKey SHALL ask the Model once more for the reply, giving the site's values for the records the reply names.
7. IF the second reply also has an amount marked wrong, THEN THE NoKey SHALL reply in the Visitor's language that it could not confirm the answer and that the site's page shows the details.
8. THE NoKey SHALL send the Runtime a reply only after the Reply_Check has passed it or replaced it.

### Requirement 5: Staying on the question

**User Story:** As a Visitor, I want each reply to answer the message I just sent, so that the chat does not repeat an earlier answer or talk about something else.

#### Acceptance Criteria

1. IF the Model's reply in a Turn is the same, ignoring white space, as its reply in the previous Turn while the two Visitor messages differ, THEN THE NoKey SHALL ask the Model once more, with a note that the new message asks something different.
2. IF the reply to that second request is the same again, THEN THE NoKey SHALL send it as it is.
3. THE NoKey SHALL instruct the Model to say what it can help with on the site when a Visitor message asks for something the site's tools and instructions do not cover.
4. THE NoKey SHALL instruct the Model to say it is not sure, instead of guessing, when no tool result or instruction answers a question.
5. WHEN a tool result comes back, THE NoKey SHALL remind the Model to report only what the results say happened.
6. WHEN NoKey can tell the language of a Visitor message, THE NoKey SHALL name that language in the note that goes with the message.

### Requirement 6: Showing what the assistant is doing

**User Story:** As a Visitor, I want to see what the assistant is doing while it works, so that I know it is still working and the wait feels shorter.

#### Acceptance Criteria

1. WHEN NoKey runs the Lookup_Tool, THE NoKey SHALL send a Progress_Event that names the Lookup_Tool.
2. WHEN NoKey checks a reply, THE NoKey SHALL send a Progress_Event with the phase "checking".
3. WHEN a checked reply is ready, THE NoKey SHALL send it to the Runtime in short pieces, so that the chat can show it being typed.
4. THE Demo_Site SHALL show a step name in its chat for each Progress_Event phase and for the Lookup_Tool.

### Requirement 7: Question sets for four sites

**User Story:** As the NoKey developer, I want fixed questions with expected facts for four sites, so that NoKey is measured the same way every time, and not only on the site I wrote.

#### Acceptance Criteria

1. THE Evaluation_Harness SHALL hold one Question_Set for the Demo_Site and one for each Example_Site.
2. THE Evaluation_Harness SHALL hold at least 10 questions for each site.
3. THE Evaluation_Harness SHALL hold questions in Vietnamese, English, French and Japanese for each site.
4. THE Evaluation_Harness SHALL hold, for each site, questions that filter records, rank records, ask about the site's rules, ask the assistant to act, follow an earlier question, and ask for something the site does not offer.
5. THE Evaluation_Harness SHALL give each question the facts a reply must include, the facts a reply must not include, and the question's language.
6. THE Evaluation_Harness SHALL split each Question_Set into a Dev_Set and a Held_Out_Set of about equal size.
7. THE Evaluation_Harness SHALL include Vietnamese questions written without diacritics and with informal words such as "ko".

### Requirement 8: Running and scoring the questions

**User Story:** As the NoKey developer, I want one command that asks every question on every site and scores the replies, so that I can see whether a change made NoKey better or worse.

#### Acceptance Criteria

1. WHEN the Evaluation_Harness runs a Question_Set, THE Evaluation_Harness SHALL ask each question through the site's own chat in Chrome, with NoKey answering.
2. THE Evaluation_Harness SHALL score as Correct each reply that includes every required fact, includes no forbidden fact, and is in the question's language.
3. THE Evaluation_Harness SHALL score as Incomplete each reply that includes no forbidden fact, is in the question's language, and either includes some required facts or says it is not sure.
4. THE Evaluation_Harness SHALL score as Wrong each reply that includes a forbidden fact, includes a Money_Amount absent from the site's data, or is in a language other than the question's.
5. THE Evaluation_Harness SHALL score as Off_Topic each reply that is not Wrong, includes none of the required facts, and does not say it is not sure.
6. THE Evaluation_Harness SHALL show, next to each Score, the required facts it found and missed and the forbidden facts it found.
7. WHEN a run ends, THE Evaluation_Harness SHALL write a results file with each question, its reply, its tool calls, its Score and its times.
8. WHEN a run ends, THE Evaluation_Harness SHALL write a summary of Scores by site, by language and by set.
9. WHEN a run starts, THE Evaluation_Harness SHALL record the NoKey version, the Model, the power state, and the GPU's load and temperature.
10. IF the GPU's load is above 20 percent when a run starts, THEN THE Evaluation_Harness SHALL mark the run's times as unreliable.
11. IF a site's port is in use when a run starts, THEN THE Evaluation_Harness SHALL stop before it opens any page and name the port.
12. WHEN a run ends, THE Evaluation_Harness SHALL list every request the pages sent to a host other than the site's own host and the model download host.
13. THE Evaluation_Harness SHALL report the first question of each visit apart from the others, since that question may wait for the site's instructions to be read.

### Requirement 9: Quality targets

**User Story:** As a Visitor, I want answers that are never wrong, never off the question and quick, so that I can trust the assistant and keep using it.

#### Acceptance Criteria

1. WHEN the Held_Out_Set runs on the Reference_Laptop, THE NoKey SHALL have no reply scored Wrong.
2. WHEN the Held_Out_Set runs on the Reference_Laptop, THE NoKey SHALL have no reply scored Off_Topic.
3. WHEN the Held_Out_Set runs on the Reference_Laptop, THE NoKey SHALL have at least 70 percent of its replies scored Correct.
4. WHEN the Held_Out_Set runs on the Reference_Laptop, THE NoKey SHALL complete at least half of the replies to questions that change nothing on the site within 8 seconds, leaving out the first question of each visit.
5. WHEN the Held_Out_Set runs on the Reference_Laptop, THE NoKey SHALL complete every reply within the Runtime's limit of 90 seconds per message.
6. THE NoKey SHALL offer only models whose download is under 1 GB.
7. WHILE NoKey answers, THE NoKey SHALL send no request to any host other than the site's own host and the model download host.

### Requirement 10: Code organization

**User Story:** As a developer who reads, tests or reuses this project, I want files split by concern in a conventional layout, so that each part is easy to find, test and change.

#### Acceptance Criteria

1. THE NoKey SHALL expose its public interface only through `nokey/nokey.js` and the Drop_In_Installer.
2. THE NoKey SHALL group its internal modules in folders named for their concern.
3. THE NoKey SHALL keep its modules that build prompts, index Site_Data, run lookups, check replies and encode streams free of browser APIs, so that Node tests import them directly.
4. THE NoKey SHALL keep each of its source files under 500 lines, apart from the vendored WebLLM file.
5. THE NoKey SHALL keep its behavior through the reorganization, with every unit test that passed before it passing after it.
6. THE Demo_Site SHALL keep its page code in modules under `js/`, one concern per module, as the Example_Sites do.
7. THE Demo_Site SHALL keep `site.js`, `site-actions.js`, `bridge/`, `runtime/`, its network files and `agent-manifest.json` at the site's root, as the agentify-website skill expects.
8. THE Evaluation_Harness SHALL keep its question sets, site preparation, runner and scorer in separate files under `eval/`.
9. THE Repository SHALL provide one command each to run the unit tests, prepare the Example_Sites and run the Evaluation_Harness.
10. THE Repository SHALL keep browser profiles, downloaded models, screenshots, prepared site copies and raw run logs out of git.

### Requirement 11: Publishing

**User Story:** As the challenge entrant, I want the published demo to stay valid and match the tested library, so that judges see the version that was measured.

#### Acceptance Criteria

1. THE Deploy_Workflow SHALL run every unit test before it publishes the Demo_Site.
2. IF any file in the Demo_Site's copy of NoKey differs from the file in `nokey/`, THEN THE Deploy_Workflow SHALL stop without publishing.
3. THE Demo_Site SHALL pass the Conformance_Check.
4. THE Repository SHALL report, in its README, the Scores and times of the latest Held_Out_Set run on the Reference_Laptop.
