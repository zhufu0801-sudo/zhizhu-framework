// Reviewed UI resources. Company content is never passed through this catalog.
export const en=Object.fromEntries(`
这个模型不支持工具调用：助手查库存、查表都要用工具。本机请换成支持工具的模型（例如 qwen3），云端请换模型或接口。	This model cannot call tools; the assistant needs tools to read stock and tables. Locally pick a model with tool calling (e.g. qwen3); in the cloud change the model or API.
请选择要加的工具	Choose the tools to add
请在问题中注明要合计的数值字段名称	Specify the numeric field to total in your question
关系数量超过画像上限	The number of relationships exceeds the profile limit
标准答案不存在	Standard answer not found
标准答案已变化，请刷新	The standard answer has changed. Refresh to continue
请核对标准答案和有效原文	Check the standard answer and valid source text
最多20个别名，答案正文无需填写引用编号	Up to 20 aliases. Citation numbers are not needed in the answer body
请提供1至12条原文依据	Provide 1 to 12 supporting source excerpts
标准答案的原文依据无效	The supporting source text for the standard answer is invalid
标准问题不能为空	The standard question cannot be empty
已有相同问题或别名的标准答案	A standard answer with the same question or alias already exists
检测到疑似个人信息或凭据，请核对并确认以机密资料保存	Possible personal information or credentials detected. Check and confirm saving as confidential documents
发现疑似敏感信息：	Potentially sensitive information found:
账号已停用，请联系企业管理员	Your account is disabled. Contact a company administrator
请先交接管理员权限，再停用账号	Transfer administrator permissions before disabling the account
成员状态已变化，请刷新	The member's status has changed. Refresh to continue
停用名单格式无效或邮箱重复	The deactivation list has an invalid format or duplicate email addresses
名单包含非本企业成员	The list includes people who are not members of this company
请确认成员状态变更	Confirm the member status changes
成员状态格式无效	Invalid member status format
仅可为本企业有效的非管理员成员生成恢复链接	Recovery links can only be generated for active members of this company who are not administrators
请验证当前密码	Verify your current password
跨企业账号请使用本人邮箱恢复密码	For accounts in multiple companies, use your own email address to reset your password
会话不存在	Session not found
数据库标识无效	Invalid database identifier
数据库地址无效	Invalid database address
非本机数据库必须启用TLS	TLS is required for databases on other machines
请使用无管理权限的专用只读数据库账号	Use a dedicated read-only database account without administrator permissions
数据库查询超时，请缩小范围	The database query timed out. Narrow the scope
数据库连接或查询失败，请检查地址、TLS、权限与字段定义	Database connection or query failed. Check the address, TLS, permissions, and field definitions
不可接入系统schema	System schema connections are not allowed
单个连接最多审核200张表，请使用专用schema	Review up to 200 tables per connection. Use a dedicated schema
连接账号具有表所有权或写权限，请改用专用只读账号	The connection account owns tables or has write permissions. Use a dedicated read-only account
字段数量超过接入上限	The number of fields exceeds the connection limit
请选择画像中的数据表	Select a data table from the profile
字段不在已审核数据表中	The field is not in a reviewed data table
请选择1至20个输出字段	Select 1 to 20 output fields
输出字段不能重复	Output fields cannot be duplicated
请选择本人、部门或全企业范围	Select a scope: yourself, your department, or the entire company
请填写1至20个数据查询关键词	Enter 1 to 20 data query keywords
部门映射无效	Invalid department mapping
查询身份无效	Invalid query identity
没有可查询的部门数据	No department data is available to query
不支持的数据库查询操作	Unsupported database query operation
不接受自由SQL	Free-form SQL is not accepted
筛选条件过多	Too many filters
筛选条件无效	Invalid filter
求和字段必须为已审核数值列	The sum field must be a reviewed numeric column
结果上限须为1至100	The result limit must be 1 to 100
数据库连接不存在或已停用	The database connection does not exist or is disabled
数据库查询繁忙，请稍后重试	Database queries are busy. Try again later
数据库连接已变化，请重新操作	The database connection has changed. Repeat the operation
数据集已变化或未经审核	The dataset has changed or has not been reviewed
数据权限已变化，请重新查询	Data permissions have changed. Run the query again
查询结果过大，请增加筛选条件或减少行数	The query result is too large. Add filters or reduce the number of rows
数据库连接已变化，请刷新	The database connection has changed. Refresh to continue
修改连接须重新填写数据库密码	Re-enter the database password to change the connection
请先读取数据库结构画像	Load the database schema profile first
部门映射不属于本企业	The department mapping does not belong to this company
数据集不存在	Dataset not found
数据集已变化，请刷新	The dataset has changed. Refresh to continue
请确认数据字段和访问范围	Confirm the data fields and access scope
数据集未经审核	The dataset has not been reviewed
结构化文件最多50列	Structured files can have up to 50 columns
结构化文件最多5000行	Structured files can have up to 5000 rows
结构化字段最多4000字符	Structured fields can contain up to 4000 characters
结构化文件不能超过1MB	Structured files cannot exceed 1MB
结构化文件必须只有一个工作表	Structured files must contain exactly one worksheet
结构化文件最多5000行和50列	Structured files can have up to 5000 rows and 50 columns
结构化文件不接受公式、日期对象、链接或合并单元格，请先转换为明确文本	Structured files cannot contain formulas, date objects, links, or merged cells. Convert them to plain text first
结构化文件仅支持CSV和XLSX	Only CSV and XLSX structured files are supported
首行必须为非空且不重复的字段名称	The first row must contain nonempty, unique field names
记录为空或各行列数不一致	Records are empty or rows have different numbers of columns
数值格式无法安全求和	This numeric format cannot be safely summed
请核对结构化文件并确认导入	Check the structured file and confirm the import
预览已失效，请重新上传	The preview is no longer valid. Upload the file again
文件数据源不存在	File data source not found
文件数据源已变化，请重新预览	The file data source has changed. Preview it again
请通过文件预览更新结构化数据	Update structured data through the file preview
问题匹配多个数据集，请补充具体数据集名称	The question matches multiple datasets. Add the specific dataset name
诊断期间资料权限已变化	Document permissions changed during diagnostics
一次最多选择20份资料	Select up to 20 documents at a time
候选题来源无效	Invalid candidate question source
资料缺少可生成候选题的正文	The document has no body text suitable for generating candidate questions
请先添加原始资料	Add original documents first
请人工核对候选题和预期答案	Manually check the candidate questions and expected answers
候选题预览已失效	The candidate question preview is no longer valid
候选题数量不一致	The candidate question count does not match
候选题来源已变化	The candidate question source has changed
预期答案不能为空	The expected answer cannot be empty
定时验收设置已变化	Scheduled acceptance check settings have changed
定时验收设置无效	Invalid scheduled acceptance check settings
请确认定时模型验收会消耗额度	Confirm that scheduled model acceptance checks will consume quota
负责人须为本企业管理员或编辑者	The owner must be a company administrator or editor in this company
复核日期无效	Invalid review date
同步配置已变化，请重新确认	Sync settings have changed. Confirm them again
同步响应格式或大小无效	Invalid sync response format or size
同步记录标识、版本或删除标志无效	Invalid sync record identifier, version, or deletion flag
同步游标没有推进	The sync cursor has not advanced
上游版本回退或同版本内容变化	The upstream version went backwards or content changed within the same version
同步资料已被本地编辑，请人工解决冲突	A synced document was edited locally. Resolve the conflict manually
资料已在本地删除，请人工解决冲突	The document was deleted locally. Resolve the conflict manually
来源同步失败，请检查服务	Source sync failed. Check the service
同步正在执行，请完成后修改	Sync is running. Wait until it finishes before making changes
同步配置已变化，请刷新	Sync settings have changed. Refresh to continue
请确认只读变更接口及同步周期	Confirm the read-only changes API and sync interval
请先在知识接入页配置HTTP连接	Configure an HTTP connection on the knowledge connections page first
来源已有同步记录，不能直接换连接；请为新来源建立独立助手	The source has a sync history, so its connection cannot be changed directly. Create a separate assistant for the new source
请先保存同步设置	Save the sync settings first
请由同步设置的管理员执行或重新保存设置	Ask the administrator who configured sync to run it, or save the settings again
请明确确认下次同步可覆盖此资料的本地编辑	Explicitly confirm that the next sync may overwrite local edits to this document
冲突记录已变化，请刷新	The conflict record has changed. Refresh to continue
名单只允许四列	The list can have only four columns
每批最多300人	Up to 300 people per batch
名单字段过长	A list field is too long
CSV引号格式无效	Invalid CSV quotation format
CSV引号未闭合	Unclosed CSV quotation mark
员工名单不能超过1MB	The employee list cannot exceed 1MB
名单必须只有一个工作表	The list must contain exactly one worksheet
名单最多300人和四列	The list can have up to 300 people and four columns
名单只接受文本单元格，不接受公式、链接或合并单元格	The list accepts text cells only. Formulas, links, and merged cells are not allowed
员工名单仅支持CSV和XLSX	Only CSV and XLSX employee lists are supported
表头须为：name,email,department,role	Column headers must be: name,email,department,role
名单须为1至300人	The list must contain 1 to 300 people
行须有四列	The row must have four columns
行邮箱无效	The row has an invalid email address
行角色须为member或editor	The row's role must be member or editor
行邮箱重复	The row has a duplicate email address
行部门不存在，请先创建部门	The row's department does not exist. Create the department first
待确认名单过多，请稍后重试	Too many lists awaiting confirmation. Try again later
名单文件无效或超过1MB	The list file is invalid or exceeds 1MB
激活链接无效或已过期	The activation link is invalid or expired
邀请管理员权限已变化，请重新邀请	The inviting administrator's permissions have changed. Send a new invitation
邀请部门已停用，请重新邀请	The invitation's department is disabled. Send a new invitation
请使用受邀邮箱的密码账号登录	Sign in with the password for the invited email account
此邮箱已有账号，请先使用密码登录	This email address already has an account. Sign in with your password first
邮箱已注册，请登录后重试	This email address is already registered. Sign in and try again
已是企业成员，请联系管理员调整权限	You are already a company member. Contact an administrator to change your permissions
请确认名单和权限	Confirm the list and permissions
名单预览不存在	List preview not found
预览已过期，请重新上传	The preview has expired. Upload the file again
成员、部门或邀请已变化，请重新预览	Members, departments, or invitations have changed. Preview the list again
待激活邀请最多1000人	Up to 1000 invitations can await activation
邀请不存在	Invitation not found
邮件正在投递	Email delivery is in progress
上次投递未确认，请明确重试	The previous delivery is unconfirmed. Explicitly confirm a retry
不支持的邀请操作	Unsupported invitation operation
生成与兼容参数	Generation and compatibility settings
最大输出 token	Maximum output token count
模型上下文窗口	Model context window
生成超时（秒）	Generation timeout (seconds)
兼容 API 输出参数	Compatible API output parameter
温度参数	Temperature
自动设置	Set automatically
不发送（部分推理 API）	Do not send (some reasoning APIs)
推理强度	Reasoning effort
不发送（由模型服务决定）	Do not send (let the model service decide)
推理强度只对支持它的服务有效，可选值因模型而异；Responses 接口不发送温度参数。	Reasoning effort applies only to services that support it. Available values vary by model. Temperature is not sent when using the Responses API.
上下文窗口应与模型部署一致。本地窗口越大越占内存；API 窗口用于发送前检查，不会改变提供方限制。输出额度可能包含模型思考。	The context window should match the model deployment. Larger local windows use more memory. API windows are checked before sending and do not change provider limits. The output quota may include model reasoning.
模型配置已变化，请刷新后重试	Model settings have changed. Refresh and try again
模型生成参数超出允许范围	Model generation parameters are outside the allowed range
上下文窗口需大于输出额度与提示预留之和	The context window must exceed the output quota plus the reserved prompt space
输入资料超过模型上下文窗口，请缩小问题或提高模型上下文配置	Input documents exceed the model context window. Narrow the question or increase the configured context window
保存方式	Save method
新增资料	Add documents
更新原资料	Update the original document
更新将保留资料ID、密级、部门范围和有效期；旧摘要需要重新生成与审核，员工正文需重新发布后更新。	Updating preserves the document ID, confidentiality level, department scope, and validity period. Old summaries must be regenerated and reviewed. The body text shown to employees updates after republishing.
首个差异所在原文行	Source text line with the first difference
查看更新前的正文	View the previous body text
更新前的正文	Previous body text
我已对照原资料核对新文件，确认更新这个版本	I have checked the new file against the original document and confirm updating this version
要更新的资料不存在	The document to update does not exist
资料已更新，请刷新后重新核对文件	The document has been updated. Refresh and check the file again
请确认已核对更新前后的资料	Confirm that you have checked the document before and after the update
文件内容与当前资料相同，无需更新	The file content matches the current document. No update is needed
分段摘要超过长度上限，请调整模型或缩小主题范围	A section summary exceeds the length limit. Adjust the model or narrow the topic
摘要超过一小时执行上限，请缩小主题范围；不会自动重试	Summarization exceeded the one-hour time limit. Narrow the topic. It will not retry automatically
来源合计超过 600000 字符，请缩小主题范围	Sources exceed 600000 characters in total. Narrow the topic
文字编码	Text encoding
上传前选择文字编码；JSON 固定使用 UTF-8。乱码请取消任务后重新选择编码上传，保存前务必核对。	Select the text encoding before uploading. JSON always uses UTF-8. If text is garbled, cancel the task and upload again with the correct encoding. Check the content before saving.
文字编码不匹配或包含无效字节，请取消任务，选择正确编码后重新上传	The text encoding does not match or the file contains invalid bytes. Cancel the task, select the correct encoding, and upload again
文字编码选项无效	Invalid text encoding option
自选文字编码仅用于 TXT、MD 和 CSV	Custom text encoding applies only to TXT, MD, and CSV
Word 标题和表格按提取结构显示；表头候选、合并单元格及列表原编号请对照原文件核对，图片文字不自动识别。	Word headings and tables are shown using the extracted structure. Check candidate header rows, merged cells, and original list numbering against the original file. Text in images is not recognized automatically.
知识结构格式无效	Invalid knowledge structure format
知识结构数组无效或超出数量限制	The knowledge structure array is invalid or exceeds the item limit
知识结构中存在重复标识	The knowledge structure contains duplicate identifiers
对象标识只能包含字母、数字、下划线和短横线	Object identifiers can contain only letters, numbers, underscores, and hyphens
关系或概念的原文依据不存在，请选择当前资料中的原句	The supporting source text for the relationship or concept does not exist. Select a sentence from the current document
每个概念或关系至少需要一条原文依据	Each concept or relationship needs at least one supporting source excerpt
关系定义引用了不存在的对象类型	The relationship definition refers to an object type that does not exist
实体引用了不存在的对象类型	The entity refers to an object type that does not exist
关系两端的实体类型不符合本体定义	The entity types at the two ends of the relationship do not match the ontology definition
关系原句必须包含两端实体的名称或别名；关系含义仍需人工核对	The source sentence must contain the names or aliases of both entities. The relationship's meaning still requires manual review
知识结构已变化，请刷新后编辑	The knowledge structure has changed. Refresh before editing
请核对当前结构和原文并确认审核	Check the current structure against the source text and confirm the review
结构为空或原文已变化，请重新保存并核对	The structure is empty or the source text has changed. Save again and check
不支持此知识结构操作	This knowledge structure operation is not supported
知识包数组无效或超出数量限制	The knowledge package array is invalid or exceeds the item limit
知识包格式无效	Invalid knowledge package format
知识包标识无效	Invalid knowledge package identifier
不支持的知识包格式	Unsupported knowledge package format
知识包最多4MB	Knowledge packages can be up to 4MB
知识包必须包含原文资料	The knowledge package must include source documents
知识包包含重复标识或相同原文	The knowledge package contains duplicate identifiers or identical source text
Wiki 必须引用包内原文	Wiki must cite source text within the package
待核对的知识包过多，请稍后重试	Too many knowledge packages awaiting review. Try again later
部分 Wiki 来源已删除，请修复或归档后导出	Some Wiki sources have been deleted. Repair or archive the affected pages before exporting
请核对原文、权限和派生草稿后确认导入	Check the source text, permissions, and derived drafts, then confirm the import
导入预览已过期，请重新预览	The import preview has expired. Preview it again
助手资料数量最多300份	An assistant can have up to 300 documents
原文已存在；请更新现有资料，不重复导入	The source text already exists. Update the existing document instead of importing it again
Wiki 页面数量最多100	Up to 100 Wiki pages
外部连接已变化，请刷新	The external connection has changed. Refresh to continue
请先配置外部知识连接	Configure an external knowledge connection first
外部知识检索失败，请检查服务、协议及连接凭据	External knowledge retrieval failed. Check the service, protocol, and connection credentials
外部连接已变化，请重试	The external connection has changed. Try again
外部系统未返回资料	The external system returned no documents
外部检索结果的评分无效	Invalid external retrieval result score
不支持此知识交换操作	This knowledge exchange operation is not supported
无法整理：请检查来源有效期、编辑权限与回答模型配置	Unable to organize content. Check source validity periods, editing permissions, and answer model settings
回答模型未完成摘要，请检查连接及模型输出后重试	The answer model did not finish the summary. Check the connection and model output, then try again
生成期间来源、模型或草稿发生变化，结果未覆盖原稿	Sources, the model, or the draft changed during generation. The original draft was not overwritten
摘要被模型输出上限截断，请缩小主题范围后重新生成	The summary was cut off by the model output limit. Narrow the topic and generate it again
摘要缺少有效来源编号或正文格式无效，请重新生成并核对	The summary lacks valid source numbers or has an invalid body format. Generate it again and check
摘要保存失败，请检查服务状态后重试	Failed to save the summary. Check the service status and try again
模型输出达到上限但未生成正文，请缩小主题范围	The model reached the output limit without generating body text. Narrow the topic
回答模型 tokens（不含嵌入）	Answer model tokens (excluding embeddings)
嵌入模型与向量 RAG	Embedding model and vector RAG
嵌入模型将资料和问题转换为向量。启用后，获准的企业资料（包括管理员资料）会发送到此模型；回答模型单独配置。	The embedding model converts documents and questions into vectors. When enabled, authorized company documents, including administrator documents, are sent to this model. Configure the answer model separately.
检索方式	Retrieval method
关键词检索	Keyword retrieval
向量与关键词混合检索	Hybrid vector and keyword retrieval
嵌入接口	Embedding API
嵌入模型名称	Embedding model name
API 密钥	API key
最低相似度	Minimum similarity
问题前缀（按模型说明填写）	Question prefix (follow the model instructions)
资料前缀（按模型说明填写）	Document prefix (follow the model instructions)
更改配置会重建索引并使旧验收失效。模型权重更换后也需重新保存配置。索引失败不会自动回退；请用企业样题校准相似度阈值。	Changing these settings rebuilds the index and invalidates previous acceptance checks. Save the settings again after changing model weights. Index failures do not trigger an automatic fallback. Calibrate the similarity threshold with company sample questions.
保存嵌入配置	Save embedding settings
测试嵌入连接	Test the embedding connection
向量索引	Vector index
未启用	Not enabled
等待同步	Waiting to sync
正在构建	Building
索引就绪	Index ready
索引失败	Index failed
片段	Chunk
维度	Dimensions
重建索引	Rebuild the index
嵌入连接成功，维度：	Embedding connection successful. Dimensions:
嵌入配置已保存，索引将自动同步	Embedding settings saved. The index will sync automatically
已启用的向量索引已就绪	The enabled vector index is ready
当前为向量与关键词混合检索	Currently using hybrid vector and keyword retrieval
当前为关键词检索	Currently using keyword retrieval
此检查不等于生产安全认证，回答仍需核对引用。	This check is not a production security certification. Check answer citations.
检索验证（不调用回答模型）	Retrieval validation (without calling the answer model)
启用向量检索时，问题也会发送给嵌入模型。回答需核对引用。设为“自动”时，规则拿不准的问题会把问题本身发给回答模型来选读取方式；Wiki 查不到时改查原文。	When vector retrieval is enabled, questions are also sent to the embedding model. Check answer citations. In "auto" mode, a question the rules cannot place is sent (the question only) to the answer model to choose how to read; when the Wiki holds nothing, the original text is read.
嵌入模型、权限过滤、版本化向量索引与混合检索、资料快照和引用	Embedding model, permission filtering, versioned vector index and hybrid retrieval, document snapshots, and citations
企业语料跨语言质量校准、原文件定位和冲突资料处理	Cross-language retrieval quality calibration for company documents, locating content in original files, and handling conflicting documents
嵌入请求批次无效	Invalid embedding request batch
嵌入模型返回格式或维度无效	Invalid embedding model response format or dimensions
单助手索引超过 5000 片段，请拆分知识库	The assistant's index exceeds 5000 chunks. Split the knowledge base
向量索引失败，请检查嵌入模型连接、维度和资料长度后重建	Vector indexing failed. Check the embedding model connection, dimensions, and document length, then rebuild
向量索引未就绪，请等待同步或重建	The vector index is not ready. Wait for sync or rebuild it
向量索引与资料版本不一致，请重建	The vector index does not match the document version. Rebuild it
索引或模型配置已变化，请重新提问	The index or model settings have changed. Ask your question again
请先保存嵌入模型配置	Save the embedding model settings first
相似度阈值必须在 0 到 1 之间	The similarity threshold must be between 0 and 1
嵌入配置已变化，请刷新后重试	Embedding settings have changed. Refresh and try again
请先启用嵌入模型	Enable the embedding model first
导入任务	Import tasks
任务保存在本机；页面关闭不影响处理。解析成功后请预览并确认保存。	Tasks are saved on this machine and continue processing after you close the page. After parsing succeeds, preview the content and confirm saving.
刷新任务	Refresh tasks
等待解析	Waiting to parse
正在解析	Parsing
待确认	Awaiting confirmation
解析失败	Parsing failed
已保存	Saved
已取消	Canceled
预览并保存	Preview and save
重试	Retry
取消任务	Cancel the task
暂无导入任务	No import tasks yet
请检查正文、名称和可见范围，确认后加入草稿知识库。	Check the body text, name, and visibility, then confirm adding it to the draft knowledge base.
已有相同正文，不能重复导入	Identical body text already exists. Duplicate imports are not allowed
已有同名资料，请修改名称或在原资料中更新	A document with this name already exists. Rename it or update the original document
资料名称	Document name
分类	Category
可见范围	Visibility
正文预览	Body text preview
需要修改正文时，可保存后在资料列表编辑；不会自动发布。	To change the body text, save it and then edit it in the document list. It will not be published automatically.
确认保存	Confirm and save
资料已保存到草稿，发布前需要重新验收	The document was saved as a draft. Run acceptance checks again before publishing
一次最多选择 10 个文件	Select up to 10 files at a time
已提交任务：	Tasks submitted:
导入任务不存在	Import task not found
解析失败或正文为空，请检查格式、加密、扫描件及文件大小后重试	Parsing failed or the body text is empty. Check the format, encryption, scanned content, and file size, then try again
任务创建者已无编辑权限或助手已归档	The task creator no longer has editing permissions, or the assistant has been archived
文件格式不支持	Unsupported file format
文件编码无效	Invalid file encoding
文件内容为空	The file is empty
同一请求标识不能用于不同文件	The same request identifier cannot be used for different files
待处理任务过多，请先完成或取消旧任务	Too many pending tasks. Complete or cancel earlier tasks first
已保存任务不能取消，请在资料列表管理	Saved tasks cannot be canceled. Manage them in the document list
只有失败任务可以重试	Only failed tasks can be retried
已达到三次解析上限，请取消后检查文件	The limit of three parsing attempts has been reached. Cancel the task and check the file
任务尚未完成解析或已取消	The task has not finished parsing or has been canceled
JSON 文件内容无效	Invalid JSON file content
还有未完成的导入任务，请保存或取消后重新验收	Some import tasks are unfinished. Save or cancel them, then run acceptance checks again
导入任务全部处理完成	All import tasks have been processed
导入企业需求	Import company requirements
检查需求	Check requirements
开通检查	Setup check
导入需求清单，先检查，再创建空白助手。不会上传知识资料或自动发布。	Import a requirements list, check it, then create a blank assistant. This does not upload knowledge documents or publish automatically.
需求包文件	Requirements package file
需求内容	Requirements content
仅支持规范化 JSON，最大 64 KB。请勿填写密钥、密码或个人敏感资料。	Only standardized JSON is supported, up to 64 KB. Do not include keys, passwords, or sensitive personal information.
检查以下内容后创建。现有助手和资料不会被覆盖。	Check the following before creating. Existing assistants and documents will not be overwritten.
默认仅允许本机或企业内网模型	Only models on this machine or the company network are allowed by default
待准备的资料	Documents to prepare
尚未填写资料清单	No document list provided yet
尚未填写测试题	No test questions provided yet
测试题	Test questions
示例测试需按企业真实制度核对；不会生成虚构知识。	Check sample tests against actual company policies. No fictional knowledge will be generated.
创建空白助手	Create a blank assistant
已满足本机模型试用检查	Local model trial checks passed
还有准备事项，请按顺序完成	Some preparation remains. Complete the steps in order
保密设置已确认	Confidentiality settings confirmed
已保存知识资料	Knowledge documents saved
已准备测试题	Test questions prepared
已填写允许使用的模型	Allowed models specified
当前配置通过真实模型回归	The current configuration passed regression testing with a real model
已完成	Completed
待完成	To do
此检查不等于生产安全认证。当前为关键词检索，尚无向量索引；模型配置不等于连接成功，以真实模型回归为准。	This check is not a production security certification. Keyword retrieval is currently used, with no vector index. Model configuration does not confirm connectivity. Use regression testing with a real model to verify.
资料清单是提示，不会自动判断上传内容是否完整。	The document list is a guide. Uploaded content is not automatically checked for completeness.
模型发送范围	Scope of data sent to models
请选择发送范围	Select the scope of data to send
仅本机或企业内网	Only this machine or the company network
允许企业已配置的模型（含云端）	Allow company-configured models (including cloud models)
限制适用于整个助手的问题与资料；收紧限制立即影响旧发布版本。内网模型自身是否转发数据需另行核查。	The restriction applies to all questions and documents for this assistant. Tighter restrictions immediately affect previously published versions. Check separately whether models on the company network forward data.
需求包超过 64 KB	The requirements package exceeds 64 KB
需求包包含不支持的字段；请勿导入密钥或连接凭据	The requirements package contains unsupported fields. Do not import keys or connection credentials
需求包版本必须为 1	The requirements package version must be 1
资料清单与测试题必须是数组，最多各 30 项	Document lists and test questions must be arrays, with up to 30 items each
测试答案关键词不能为空	Test answer keywords cannot be empty
保密设置禁止向云端模型发送问题和资料	Confidentiality settings prohibit sending questions and documents to cloud models
需求导入的助手需配置模型并通过真实模型回归	Assistants created from imported requirements must have a model configured and pass regression testing with a real model
界面语言	Interface language
企业管理员	Company administrator
资料编辑者	Document editor
普通成员	Member
请求失败	Request failed
关闭	Close
加入企业	Join a company
邀请码	Invitation code
知筑	知筑
企业的知识。	Your company's knowledge.
自己的 AI。	Your own AI.
从资料到回答，从验证到发布。	From documents to answers, from validation to publishing.
自己管理，可以连接内网或云端模型。	Run it yourself and connect to company or cloud models.
服务端存储	Server storage
支持内网与云端模型，无自动云端回退	Supports company network and cloud models, with no automatic cloud fallback
登录	Sign in
创建账号	Create an account
建立你的企业空间	Create your company
登录知筑	Sign in to 知筑
登录后会打开你刚才要看的页面。	After signing in, the page you wanted opens.
你的姓名	Your name
邮箱	Email
账号或邮箱	Account or email
密码	Password
公司名称（有邀请码时可不填）	Company name (optional with an invitation code)
邀请码（加入已有公司时填写）	Invitation code (to join an existing company)
创建账号并进入	Create an account and enter
密码至少 10 个字符。此试用版不发送邮箱验证码。	Passwords must contain at least 10 characters. This trial does not send email verification codes.
账号和资料保存在知筑服务器的数据目录中。	Accounts and documents are kept in the 知筑 server’s data folder.
企业 AI · 本机试用版	Company AI · Local trial
企业空间	Company
工作空间	Workspace
资料存储：本机 SQLite	Document storage: local SQLite
服务已连接	Connected
无遥测、无外部字体。管理员配置的模型、工具、SSO、邮件与告警请求会发往对应的服务。	No telemetry or external fonts. Requests to administrator-configured models, tools, SSO, email and alerts go to those services.
内网部署模型是否调用外部服务，仍需由公司模型服务管理员确认。	The company's model service administrator still needs to confirm whether models on the company network call external services.
我的助手	My assistants
使用与反馈	Usage and feedback
操作记录	Activity log
企业成员	Company members
模型连接	Model connection
备份与恢复	Backup and restore
加入其他企业	Join another company
助手	Assistant
工作台	Workbench
退出	Sign out
正在加载…	Loading…
公司的 AI，从这里开始	Your company's AI starts here
为不同团队创建助手，让知识各就其位。	Create assistants for different teams and organize knowledge where it belongs.
＋ 创建助手	＋ Create an assistant
已发布	Published
草稿	Draft
企业知识问答	Company knowledge Q&A
管理助手	Manage the assistant
开始问答	Start Q&A
创建第一个专属助手	Create your first dedicated assistant
还没有可用助手	No assistants available yet
先定义服务对象，再加入企业资料。这里没有混入示例知识。	Define who the assistant serves, then add company documents. No sample knowledge is included.
请联系管理员创建并发布助手。	Contact an administrator to create and publish an assistant.
首次发布：全部配置与资料	First publication: all settings and documents
助手职责、名称或回答设置已修改	The assistant's responsibilities, name, or answer settings have changed
新增资料：	Added documents:
更新资料：	Updated documents:
移除资料：	Removed documents:
← 所有助手	← All assistants
已发布 v	Published v
尚未发布	Not yet published
归档助手	Archive the assistant
职责配置	Responsibility settings
知识资料	Knowledge documents
问答测试	Q&A testing
回归测试	Regression testing
八类验收	Eight categories of acceptance checks
版本发布	Version publishing
正在加载测试题…	Loading test questions…
正在读取验收状态…	Loading acceptance check status…
让助手了解自己的职责	Define the assistant's responsibilities
配置会在发布后用于模型回答。资料内容不会覆盖这里的系统职责。	These settings apply to model answers after publishing. Document content does not override the system responsibilities set here.
主要用途	Primary use
建议写清：服务谁、解决哪些问题、遇到不确定情况联系谁。例如：“帮助新员工查找报销规定；无依据时联系财务。”	Specify who it serves, which questions it handles, and whom to contact when uncertain. For example: "Help new employees find reimbursement policies; refer them to finance when no supporting information is available."
工作职责	Responsibilities
回答边界	Answer boundaries
仅依据授权资料；无依据时说明	Use only authorized documents; state when supporting information is unavailable
允许一般性解释，但不能编造企业事实	Allow general explanations without inventing company facts
当前配置修订	Current configuration revision
· 防止覆盖其他人的编辑	· Prevents overwriting other people's edits
保存配置	Save settings
助手名称	Assistant name
员工助手	Employee assistant
客户客服	Customer support
销售顾问	Sales advisor
其他	Other
回答风格	Answer style
欢迎语	Welcome message
企业知识资料	Company knowledge documents
份资料 · 原文存储在本地服务	documents · Source text is stored in the local service
导入文件	Import files
支持文本、Office、PDF及PNG/JPEG，单份8MB。扫描页使用本地中日英OCR（最多10页）；请核对识别结果后保存。	Supports text, Office, PDF and PNG/JPEG files, up to 8MB each. Scanned pages use local Chinese, Japanese and English OCR (up to 10 pages). Review the recognized text before saving.
搜索资料	Search documents
搜索标题、分类或正文	Search titles, categories or body text
筛选资料范围	Filter by document access
全部资料	All documents
仅管理员 / 编辑者	Administrators / editors only
正文更新需要发布后才供员工问答使用；删除或收紧访问权限会立即阻止旧版本继续访问该资料。	Body text updates must be published before employees can use them in Q&A. Deleting a document or restricting access immediately blocks access to it in older versions.
＋ 新增资料	＋ Add document
搜索	Search
字符 ·	characters ·
全体成员	All members
管理员 / 编辑者	Administrators / editors
编辑	Edit
删除	Delete
没有匹配资料。可以新增或导入文件。	No matching documents. Add a document or import a file.
编辑资料	Edit document
资料正文	Document body
保存资料	Save document
未分类	Uncategorized
取消	Cancel
每次提问独立检索；不自动发送历史会话。	Each question runs a separate search. Conversation history is not sent automatically.
运行方式	Run mode
检索验证（不调用模型）	Retrieval validation (no model calls)
真实模型回答	Live model answers
发送	Send
检索使用中文片段与关键词匹配；模型回答仍需核对引用。请求失败时不会自动改用其他模型。	Retrieval matches Chinese text fragments and keywords. Check citations in model answers. Failed requests do not automatically switch to another model.
测试与问答	Testing and Q&A
向企业助手提问	Ask the company assistant
加载历史	Load history
资料版本	Document version
最新草稿	Latest draft
已发布版本	Published version
使用已发布资料	Use published documents
tokens（服务返回值）	tokens (reported by the service)
检索片段	Retrieved excerpts
，不是整份文件	, not the entire file
模型问答	Model Q&A
检索验证	Retrieval validation
✓ 正确	✓ Correct
正确	Correct
需要修改	Needs changes
发布前，看看发生了什么	Review changes before publishing
草稿不会自动影响员工。发布生成配置与资料的固定快照。	Drafts do not automatically affect employees. Publishing creates a fixed snapshot of the configuration and documents.
正在读取发布条件…	Checking publishing requirements…
发布当前草稿	Publish current draft
历史发布版本	Published version history
正在读取…	Loading…
回滚会生成一个新的发布版本，不覆盖草稿。已删除资料和当前权限仍然有效。	Rolling back creates a new published version without overwriting the draft. Document deletions and current permissions still apply.
项尚未发布的变更	unpublished changes
草稿与发布版本一致	The draft matches the published version
发布说明	Release notes
例如：更新 11 月报销规定	Example: Update the expense policy for month 11
回归测试集	Regression test set
关键词包含检查，不能替代人工评估答案质量。	Keyword checks cannot replace human review of answer quality.
模型测试会将每道测试题及其授权检索片段发送到当前配置的模型服务。	Model tests send each test question and its authorized retrieved excerpts to the currently configured model service.
＋ 添加测试题	＋ Add test question
预期包含：	Expected to include:
先保存企业常见问题和预期关键词。	Save common company questions and expected keywords first.
运行检索测试	Run retrieval tests
运行模型测试	Run model tests
期望：	Expected:
✓ 通过	✓ Passed
× 未通过	× Failed
验收此版	Run acceptance check on this version
回滚到此版	Roll back to this version
尚无发布版本	No published versions yet
身份和访问范围由知筑服务器校验。	Identity and access scope are verified by the 知筑 server.
可以直接把下面这段发给同事：	You can send this to your colleague:
请用手机或电脑打开	Open on your phone or computer
，点“创建账号”，填写邀请码：	; choose “Create account” and enter the invite code: 
（24 小时内有效）	 (valid for 24 hours)
成员	Member
角色	Role
操作	Actions
创建邀请码	Create invite code
所有者	Owner
切换为	Change to
编辑者	Editor
移除	Remove
最近 200 条管理操作。	The 200 most recent management actions.
真实记录，不填充示例统计。金额需结合供应商计费核算。	Actual records, with no sample statistics. Reconcile costs with provider billing.
累计问答（含测试）	Total Q&A requests (including tests)
服务返回的 token 总数	Total tokens reported by the service
平均响应时间	Average response time
用户反馈	User feedback
尚无反馈	No feedback yet
将企业内容带走，或从备份创建新的助手草稿。	Export company content or create a new assistant draft from a backup.
企业内容备份	Company content backup
包含助手配置、当前资料和测试集。不会导出密码、模型密钥、成员、会话、历史版本。	Includes assistant configuration, current documents and the test set. Passwords, model keys, members, conversations and version history are not exported.
恢复内容	Restore content
恢复时新建助手，不覆盖现有内容；需要重新检查资料并发布。	Restoring creates a new assistant without overwriting existing content. Review the documents and publish again.
选择备份 JSON	Select backup JSON
完整灾难恢复：停止本地服务后备份整个 data 目录，包括数据库和 master.key；密钥与数据库须一起保管。	Full disaster recovery: Stop the local service, then back up the entire data directory, including the database and master.key. Keep the key and database together.
下载内容备份	Download content backup
连接公司的模型	Connect your company's model
本机、内网或云端，数据去向由你决定。	Choose where data goes: this device, your company network or the cloud.
· 不自动回退到其他模型	· No automatic fallback to other models
数据去向	Data destination
本机 / 企业内网	This device / company network
云端服务（HTTPS）	Cloud service (HTTPS)
接口协议	API protocol
Ollama 原生 API	Ollama native API
Chat Completions 兼容接口 / vLLM	Chat Completions-compatible API / vLLM
OpenAI Responses 接口	OpenAI Responses API
OpenAI 示例：https://api.openai.com/v1。OpenAI 较新的模型调用工具时需要选择 Responses 接口。	OpenAI example: https://api.openai.com/v1. Select the Responses API for tool use with newer OpenAI models.
Ollama 示例：http://127.0.0.1:11434；vLLM 示例：http://192.168.1.20:8000/v1。地址由服务器访问。	Ollama example: http://127.0.0.1:11434; vLLM example: http://192.168.1.20:8000/v1. The server accesses these addresses.
已存密钥处理	Saved key handling
保留已有密钥（新值会替换）	Keep the saved key (a new value replaces it)
清除已有密钥	Clear the saved key
密钥仅保存在服务端，使用本机密钥加密。	Keys are stored only on the server and encrypted with the local key.
保存模型连接	Save model connection
内网模式只接受本机或私有内网地址，不调用公共云端备用模型。无法连接时直接报错。此设置不管理模型服务自身的外部转发行为。	Company network mode accepts only local or private network addresses. It does not use public cloud fallback models and reports connection failures directly. This setting does not control external forwarding by the model service itself.
当前使用云端模型	Using a cloud model
当前使用本机 / 内网模型	Using a local / company network model
尚未连接模型	No model connected yet
先选择协议并填写服务地址	Select a protocol and enter the service address first
服务基础地址	Service base URL
模型名称（必须与部署名称一致）	Model name (must match the deployed name)
填写已经部署的模型名称	Enter the name of a deployed model
API 密钥（内网服务未启用认证时可留空）	API key (optional if the internal service does not require authentication)
嵌入模型的 API 密钥（不是上面回答模型的密钥）	Embedding model API key (not the answer model key above)
已保存密钥；留空保留原值	Key saved; leave blank to keep it
不需要认证可留空	Leave blank if authentication is not required
测试连接并列出模型	Test connection and list models
创建企业助手	Create company assistant
用途	Purpose
服务谁、解决什么问题？	Who does it serve, and what problems does it solve?
例如：人事知识助手	Example: HR knowledge assistant
删除后，所有已发布版本也将立即停止检索此资料。确认删除？	Deleting this document immediately removes it from retrieval in all published versions. Delete it?
归档后该助手将无法访问。内容仍保留在数据库中。确认归档？	Archiving makes this assistant inaccessible. Its content remains in the database. Archive it?
反馈已保存	Feedback saved
添加测试题	Add test question
保存测试题	Save test question
问题	Question
回答应包含的关键词	Keywords the answer should include
多个关键词使用 | 分隔，例如：500|350	Separate keywords with |, for example: 500|350
正在逐题测试，请等待结果	Testing each question. Wait for the results
测试通过；发布前还会检查版本是否一致	Tests passed. Version consistency will be checked again before publishing
测试未通过，发布将被阻止	Tests failed. Publishing will be blocked
正在验收回滚版本，请等待	Running the acceptance check on the rollback version. Please wait
回滚版本验收通过	The rollback version passed the acceptance check
回滚版本验收未通过，请在回归测试页查看结果	The rollback version failed the acceptance check. View the results on the regression tests page
将已发布内容回滚到 v	Roll back published content to v
，草稿保持不变。继续？	. The draft will stay unchanged. Continue?
已生成回滚发布版本	Created a new published version from the rollback
邀请成员	Invite members
普通成员：使用已发布助手	Member: Use published assistants
编辑者：维护资料、助手和发布	Editor: manage documents, assistants, and publishing
生成一次性邀请码	Generate single-use invite code
加入	Join
确认移除此成员？其对本企业的访问将立即失效。	Remove this member? Their access to this company will end immediately.
正在连接模型服务…	Connecting to the model service…
连接成功。	Connected.
可用模型：	Available models:
已找到所配置的模型。	The configured model was found.
未找到配置的模型名称，请核对。	The configured model name was not found. Check the name.
未返回列表	No list returned
知筑-企业内容备份.json	知筑-企业内容备份.json
专业、友好	Professional and friendly
你好，请问有什么可以帮你？	Hello, how can I help you?
配置已保存，发布后用于员工问答	Configuration saved. It will apply to employee Q&A after publishing
资料已保存	Document saved
已发布，可切换到已发布版本测试	Published. Switch to the published version to test it
一次性邀请码	Single-use invite code
24 小时内有效，可用于注册加入或已有账号加入。请自行发送给指定同事。	Valid for 24 hours. Use it to join with a new or existing account. Send it to the intended colleague yourself.
模型配置已保存在服务端	Model configuration saved on the server
文件不能超过 8 MB	Files must not exceed 8 MB
正在解析文件…	Parsing file…
解析完成，请检查正文并保存	Parsing complete. Review the body text and save
备份超过 12 MB，请拆分	The backup exceeds 12 MB. Split it into smaller files
将从备份创建新的助手草稿，不覆盖现有内容。继续？	This will create a new assistant draft from the backup without overwriting existing content. Continue?
恢复完成，请检查新建助手并发布	Restore complete. Review and publish the new assistant
前往回归测试	Go to regression tests
开发与验收覆盖	Development and acceptance check coverage
八类能力持续跟踪。关键词回归通过，仅代表当前配置的测试结果，不等于生产质量或安全认证。	Eight capability areas are tracked continuously. Passing keyword regression tests reflects only the current configuration's test results, not production quality or security certification.
发布要求：	Publishing requirements:
当前已配置模型，需要模型回归	A model is configured. Model regression tests are required
尚未配置模型，使用检索回归	No model is configured. Use retrieval regression tests
；结果有效期 24 小时。修改后必须重测。	; results are valid for 24 hours. Retest after changes.
最近验收 #	Latest acceptance check #
已有：	Available:
待补：	Still needed:
验收要求：	Acceptance check requirements:
passed	Passed
failed	Failed
running	Running
stale	Stale
请选择模板	Select a template
选择场景模板	Select a use case template
先选择用途，再决定从演示资料还是空白内容开始。	Choose a purpose, then start with demo documents or a blank setup.
起始模式	Starting mode
演示模式（虚构资料）	Demo mode (fictional documents)
空白模式（不含示例资料）	Blank mode (no sample documents)
创建时的默认语言	Default language at creation
创建助手	Create assistant
需要准备的资料	Documents to prepare
模板版本	Template version
模板更新不会覆盖已创建的助手。	Template updates do not overwrite existing assistants.
演示资料为虚构内容，仅供体验；空白模式不创建资料和测试题。	Demo documents are fictional and for exploration only. Blank mode creates no documents or test questions.
品牌与预览	Branding and preview
品牌设置	Brand settings
公司名称	Company name
品牌短语	Brand tagline
公司介绍	Company introduction
联系方式	Contact details
推荐问题（每行一条，最多 5 条）	Suggested questions (one per line, up to 5)
默认页面语言	Default page language
回答语言	Answer language
跟随提问语言	Match the question's language
品牌色	Brand color
上传 Logo	Upload Logo
移除 Logo	Remove Logo
Logo 仅支持 PNG、JPEG 或 WebP，最大 256 KB。	Logo supports only PNG, JPEG or WebP, up to 256 KB.
预览语言	Preview language
桌面	Desktop
手机	Mobile
品牌预览（未发布）	Brand preview (unpublished)
这里只预览外观；独立网页与访客访问将在下一阶段提供。	This previews appearance only. A standalone page and guest access will be available in the next phase.
双语内容由管理员填写，不会自动翻译。未填写的语言显示占位提示。	Administrators enter bilingual content manually. It is not translated automatically. Empty language fields show placeholder prompts.
此语言尚未填写公司名称	Company name has not been entered in this language
此语言尚未填写欢迎语	Welcome message has not been entered in this language
此语言尚未填写介绍	Introduction has not been entered in this language
尚未填写联系方式	Contact details have not been entered
输入你的问题…	Enter your question…
预览中的输入框不可发送。	The preview input cannot send questions.
虚构演示	Fictional demo
保存品牌设置	Save brand settings
品牌已保存，需要重新验收后发布	Brand settings saved. Rerun the acceptance check before publishing
请填写此字段。	Fill in this field.
请填写有效的邮箱地址。	Enter a valid email address.
输入长度不符合要求。	The input length does not meet the requirements.
请检查输入格式。	Check the input format.
品牌字段格式错误或长度超限	A brand field has an invalid format or exceeds the length limit
双语字段格式错误	Invalid bilingual field format
品牌配置格式错误	Invalid brand configuration format
品牌色必须为六位十六进制颜色	Brand color must be a six-digit hexadecimal color
Logo 超过 256 KB 或格式无效	Logo exceeds 256 KB or has an invalid format
Logo 仅支持 PNG、JPEG 或 WebP 图片	Logo supports only PNG, JPEG or WebP images
Logo 图片内容与格式不符	Logo image content does not match its format
每种语言最多设置 5 个推荐问题	Each language supports up to 5 suggested questions
语言选项无效	Invalid language option
模板不存在	Template not found
请选择演示或空白模式	Select demo or blank mode
员工入口	Employee portal
运营设置	Operations settings
企业术语（每行 中文=日本語|别名）	Company terms (one per line: Chinese=Japanese|alias)
有效期至（留空不过期）	Valid until (leave blank for no expiry)
已过期	Expired
企业并发额度已满	The company's concurrent request quota has been reached
企业当日请求额度已用尽	The company's daily request quota is exhausted
设置已变化，请刷新	Settings have changed. Refresh the page
用量或保留设置无效	Invalid usage or retention settings
历史记录设置无效	Invalid history settings
上文已过期或版本变化，请开始新对话	The previous context has expired or its version has changed. Start a new conversation
上文资料权限已变化，请开始新对话	Document permissions for the previous context have changed. Start a new conversation
助手已归档	Assistant archived
员工入口只能使用已发布版本	The employee portal only supports published versions
模型流中断或未返回答案	The model stream was interrupted or returned no answer
模型流返回错误	The model stream returned an error
模型流响应无效	Invalid model stream response
客户端连接已关闭	The client connection has closed
MCP 连接未启用	MCP connection is not enabled
工具未授权	Tool is not authorized
工具定义已变化，需重新授权	The tool definition has changed. Authorize it again
工具执行失败	Tool execution failed
工具权限或连接已变化	Tool permissions or connection have changed
工具包含未授权参数	The tool contains unauthorized arguments
缺少工具必填参数	Required tool arguments are missing
工具参数类型无效	Invalid tool argument type
工具参数长度无效	Invalid tool argument length
工具参数超出范围	Tool argument is out of range
工具参数不在允许值中	Tool argument is not an allowed value
连接已变化，请刷新	The connection has changed. Refresh the page
只读 MCP、工具授权与定义指纹、参数校验、超时、虚构订单验证	Read-only MCP, tool authorization and definition fingerprints, argument validation, timeouts, and fictional order validation
实际业务系统权限验收、OAuth、写操作与幂等	Acceptance checks for real business system permissions, OAuth, write operations and idempotency
企业每日请求额度原子预留、并发限制、重启持久化；不自动回退模型	Atomic reservation of the company's daily request quota, concurrency limits and persistence across restarts; no automatic model fallback
金额及嵌入成本预算、权限隔离缓存和允许模型路由	Monetary and embedding cost budgets, permission-isolated caching and allowed model routing
问答及工具元数据追踪、失败计数、历史保留规则；不记录敏感正文	Q&A and tool metadata tracing, failure counts and history retention rules; no sensitive body text is recorded
外部告警通道、生产监控集成和运维值守	External alert channels, production monitoring integration and on-call operations
Wiki 页面不存在	Wiki page not found
请选择 1–12 份不同的原始资料	Select 1–12 different source documents
来源已删除或不属于当前助手	The source was deleted or does not belong to this assistant
来源已过期或无权访问	The source has expired or you do not have access
来源合计超过 40000 字符，请缩小主题范围	Sources exceed 40000 characters in total. Narrow the topic
Wiki 正文需包含有效的 [1] 等来源编号	Wiki body text must include valid source numbers such as [1]
该页面已有生成任务	This page already has a generation task
企业最多同时保留 5 个 Wiki 任务	A company can keep up to 5 Wiki tasks at a time
Wiki 草稿已修改，请刷新	The Wiki draft has changed. Refresh the page
Wiki 设置已变化，请刷新	Wiki settings have changed. Refresh the page
来源已变化，请重新生成草稿	Sources have changed. Regenerate the draft
请核对当前草稿与来源并确认审核	Check the current draft against its sources and confirm the review
Wiki 页面尚未发布或来源已失效	The Wiki page is unpublished or its sources are no longer valid
Wiki 生成任务尚未完成，请等待或取消后重新验收	Wiki generation is still in progress. Wait for it to finish or cancel it, then rerun the acceptance check
每个助手最多 100 个 Wiki 页面	Each assistant supports up to 100 Wiki pages
Wiki 生成失败或来源发生变化，请检查来源、模型、权限后重试	Wiki generation failed or sources changed. Check the sources, model and permissions, then retry
生成被服务重启中断，请重试	A service restart interrupted generation. Retry
部门与SSO	Departments and SSO
请在保存前修正识别结果，尤其是数字、否定和表格；不会自动发布。	Correct the recognized text before saving, especially numbers, negations and tables. It will not be published automatically.
没有识别到有效文字，请提供清晰图片或含文字的文档。	No readable text was recognized. Provide a clear image or a document containing text.
知筑 · 企业 AI 工作台	知筑 · Company AI workbench
输入与你的企业资料有关的问题…	Enter a question about your company documents…
助手职责、品牌、名称或回答设置已修改	The assistant's responsibilities, brand, name or answer settings have changed
职责、语气、双语模板、品牌预览、独立回答语言；配置变化使验收失效	Responsibilities, tone, bilingual templates, brand preview and separate answer language; configuration changes invalidate acceptance checks
竞品与承诺边界、角色诱导评测	Competitor and commitment boundaries, role manipulation evaluations
操作过于频繁，请稍后重试	Too many actions. Try again later
无权访问该企业空间	You do not have access to this company
需要管理员或编辑者权限	Administrator or editor permissions are required
需要企业管理员权限	Company administrator permissions are required
助手不存在	Assistant not found
版本不存在	Version not found
助手尚未发布	The assistant has not been published yet
资料权限在回答期间发生变化，请重新提问	Document permissions changed while generating the answer. Ask again
请求过大	Request too large
请求 JSON 无效	Invalid request JSON
邮箱格式不正确	Invalid email address format
该邮箱已注册	This email address is already registered
邀请码无效或已过期	The invite code is invalid or expired
邮箱或密码错误	Incorrect email address or password
请先登录	Sign in first
接口不存在	API endpoint not found
不能移除管理员或不存在的成员	Cannot remove an administrator or a member who does not exist
不能修改所有者角色	The owner's role cannot be changed
备份格式错误，最多恢复 50 个助手	Invalid backup format. Restore up to 50 assistants at a time
资料结构错误	Invalid document structure
配置已被其他人更新，请刷新后编辑	Someone else updated the configuration. Refresh before editing
资料不存在	Document not found
资料已更新，请刷新后编辑	The document has been updated. Refresh before editing
文件过大	File too large
文件解析失败，请确认文件未加密且格式正确	File parsing failed. Check that the file is unencrypted and in the correct format
至少添加一份资料后再发布	Add at least one document before publishing
已有一个请求正在处理	Another request is already being processed
测试至少需要一个非空关键词	A test requires at least one nonempty keyword
至少添加一道测试题，空测试集不能通过验收	Add at least one test question. An empty test set cannot pass the acceptance check
一次最多运行 20 道测试题	Run up to 20 test questions at a time
至少添加一份资料后再验收	Add at least one document before running the acceptance check
已有请求正在处理	A request is already being processed
验收期间内容发生变化，结果已失效，请重新运行	Content changed during the acceptance check, invalidating the results. Run it again
本机试用版仅接受 localhost 访问	The local trial version only accepts localhost access
来源校验失败，请从本机页面操作	Origin validation failed. Use the page on this device
仅接受 JSON 请求	Only JSON requests are accepted
页面不存在	Page not found
字段为空或长度超限	A field is empty or exceeds the length limit
字段选项无效	Invalid field option
密码须为 10–128 个字符	Passwords must contain 10–128 characters
模型地址格式不正确	Invalid model address format
请使用不含账号、查询参数的 HTTP(S) 基础地址	Use an HTTP(S) base URL without account details or query parameters
云端模型必须使用 HTTPS	Cloud models must use HTTPS
无法解析模型主机名	Cannot resolve the model hostname
不允许使用链路本地、元数据或未指定地址	Link-local, metadata and unspecified addresses are not allowed
内网模式仅允许 localhost 或私有内网 IP；公网模型请选择云端模式	Company network mode only allows localhost or private IP addresses. Select cloud mode for public models
私有地址请选择内网模式	Select company network mode for private addresses
模型地址解析发生变化或不符合所选网络范围	The resolved model address has changed or is outside the selected network scope
模型服务返回 HTTP 	The model service returned HTTP 
，请检查模型名称、密钥和协议	. Check the model name, key and protocol
，密钥无效或没有使用该模型的权限，请检查密钥	. The key is invalid or not allowed to use this model. Check the key
，额度已用完、余额不足或请求太频繁，请到模型服务商的控制台查看用量和余额	. The quota or credit is used up, or there were too many requests. Check usage and balance in the model provider's console
模型响应过大	Model response too large
模型响应中断	The model response was interrupted
模型服务未返回有效 JSON	The model service did not return valid JSON
模型连接超时，请检查服务是否启动	The model connection timed out. Check that the service is running
模型连接失败或超时，请检查地址、防火墙和服务状态	The model connection failed or timed out. Check the address, firewall and service status
尚未配置模型。请管理员设置内网或云端模型，或切换到检索验证模式。	No model is configured. Ask an administrator to configure a company network or cloud model, or switch to retrieval validation mode.
模型没有返回文本回答，请检查模型和接口兼容性	The model returned no text answer. Check model and API compatibility
支持 TXT、MD、CSV、JSON、PDF、DOCX 和 XLSX	Supports TXT, MD, CSV, JSON, PDF, DOCX and XLSX
没有提取到文字。扫描件需要先进行 OCR。	No text was extracted. Scanned documents require OCR first.
提取文字超过 60 万字符，请拆分文档	Extracted text exceeds 600,000 characters. Split the document
文件解析超时，请拆分文档	File parsing timed out. Split the document
文件过于复杂或解析失败	The file is too complex or parsing failed
解析进程提前结束	The parsing process ended early
服务暂时异常，请重试	The service is temporarily unavailable. Retry
发布被阻止：	Publishing blocked:
当前内容已通过本机关键词回归，可发布；这不代表八类能力已全部验收	The current content passed local keyword regression tests and can be published. This does not mean all eight capability areas passed acceptance checks
至少添加一份资料	Add at least one document
至少添加一道有效测试题	Add at least one valid test question
尚未执行验收	No acceptance check has been run yet
内容、权限、测试集、模型或程序版本发生变化，请重新验收	Content, permissions, the test set, model or program version has changed. Rerun the acceptance check
验收正在运行	Acceptance check in progress
验收未完成或已超过 24 小时，请重新验收	The acceptance check is incomplete or more than 24 hours old. Run it again
已配置模型，必须运行模型验收	A model is configured. Run a model acceptance check
最近一次验收未通过	The latest acceptance check failed
请重新验收	Rerun the acceptance check
验收请求失败	Acceptance check request failed
部分实现	Partially implemented
待开发	Planned
职责与品牌边界	Responsibility and brand boundaries
职责、语气、依据资料回答；配置变化使验收失效	Responsibilities, tone and document-based answers; configuration changes invalidate acceptance checks
双语模板、竞品与承诺边界、角色诱导评测	Bilingual templates, competitor and commitment boundaries, role manipulation evaluations
越界问题拒答；品牌和回答语言符合配置；不得虚构企业承诺	Decline out-of-scope questions; follow the brand and answer language settings; do not invent company commitments
知识检索与引用	Knowledge retrieval and citations
关键词检索、资料快照、来源片段	Keyword retrieval, document snapshots and source excerpts
混合检索、跨语言召回、原文件定位和冲突资料处理	Hybrid retrieval, cross-language recall, source file location and conflicting document handling
中日文及跨语言问题命中正确版本；无资料时拒答；引用支持结论	Retrieve the correct version for Chinese, Japanese and cross-language questions; decline answers without documents; ensure citations support conclusions
业务工具	Business tools
当前不执行业务操作	Business operations are not currently executed
模拟订单系统、工具白名单、参数授权、超时和幂等	Simulated order system, tool allowlist, argument authorization, timeouts and idempotency
越权与非法参数被拒绝；重复请求不重复执行；失败不得声称成功	Reject unauthorized actions and invalid arguments; prevent duplicate execution of repeated requests; never report a failure as a success
企业与资料权限	Company and document permissions
企业隔离、角色权限、撤权及删除限制历史访问	Company isolation, role permissions, and restrictions on historical access after permission revocation or deletion
访客公开授权、部门权限、工具与导出专项检查	Public guest access authorization, department permissions, and dedicated tool and export checks
跨企业、跨角色、撤权和并发权限变更测试通过；检索前后都检查权限	Pass cross-company, cross-role, permission revocation and concurrent permission change tests; check permissions before and after retrieval
注入与敏感信息防护	Injection and sensitive information protection
系统提示约束、来源校验、密钥不返回前端	System prompt constraints, origin validation and no keys returned to the frontend
输入输出检查、脱敏、文档注入及多语言攻击测试	Input and output checks, redaction, document injection tests and multilingual attack tests
恶意资料不能触发工具或泄露信息；正常问题误拦截率需评估	Prevent malicious documents from triggering tools or leaking information; evaluate false blocking of legitimate questions
缓存、路由与预算	Caching, routing and budgets
请求限流、token 记录；不自动回退模型	Request rate limits and token logging; no automatic model fallback
预算预留与熔断、权限隔离缓存、失效机制和允许模型路由	Budget reservation and circuit breakers, permission-isolated caching, invalidation and allowed model routing
并发不突破预算；跨企业不共享答案；撤权和更新使缓存失效	Keep concurrent requests within budget; do not share answers across companies; invalidate caches after permission revocation or updates
追踪与审计	Tracing and auditing
问答用量、时延、操作审计；验收记录绑定配置指纹与执行人	Q&A usage, latency and action auditing; acceptance check records are tied to configuration fingerprints and the person running them
逐请求及工具追踪、错误告警、日志脱敏和保留规则	Per-request and tool tracing, error alerts, log redaction and retention rules
错误可关联到配置、模型、来源和工具版本；日志不泄露密钥	Link errors to configuration, model, source and tool versions; keep keys out of logs
变更评测与发布	Change evaluation and publishing
持久化关键词回归、空集和失败阻断、变更失效、回滚重新验收	Persistent keyword regression tests, blocking empty or failed test sets, invalidation after changes, and new acceptance checks for rollbacks
事实一致性、攻击测试、人工评分、生产质量阈值	Factual consistency, attack tests, human scoring and production quality thresholds
关键测试失败阻止发布；并发修改不得复用结果；旧版本回滚也必须验收	Block publishing when critical tests fail; do not reuse results after concurrent changes; require acceptance checks for rollbacks to older versions
生成测试（消耗额度）	Run generation test (uses quota)
正在生成测试回答…	Generating a test answer…
生成与引用协议测试通过。	Generation and citation protocol tests passed.
生成测试只发送固定虚构文本，检查当前配置的回答与引用协议，会计入请求和生成预算。	Generation tests send only fixed fictional text to check the current answer and citation protocols. They count toward request and generation budgets.
最近生成测试	Latest generation test
请确认生成测试会消耗模型额度	Confirm that the generation test will use model quota
数据库尚未就绪	The database is not ready yet
当前数据问答仅支持记录列表、数量和合计；日期或其他筛选条件请使用数据查询接口明确指定	Data Q&A currently supports only record lists, counts and totals. Specify dates and other filters explicitly through the data query API
写操作需要人工审批，当前版本尚未开放	Write operations require human approval and are not available in this version
工具不存在	Tool not found
工具权限或插件状态已变化	Tool permissions or plugin status have changed
工具结果过大	Tool result too large
工具返回了不支持的内容	The tool returned unsupported content
插件不存在	Plugin not found
插件凭据为空或超长	Plugin credentials are empty or too long
插件凭据包含未声明的项	Plugin credentials contain undeclared fields
插件凭据应为对象	Plugin credentials must be an object
插件启用状态无效	Invalid plugin enabled state
插件未启用	The plugin is not enabled
插件未通过加载检查，不能修改设置	The plugin failed the loading check. Its settings cannot be changed
插件未通过加载检查，不能启用	The plugin failed the loading check. It cannot be enabled
插件设置中的地址无效	Invalid address in plugin settings
插件设置包含未声明的项	Plugin settings contain undeclared fields
插件设置已变化，请刷新	Plugin settings have changed. Refresh the page
插件设置的值为空或超长	A plugin setting value is empty or too long
插件设置应为对象	Plugin settings must be an object
缺少必填的插件设置	Required plugin settings are missing
该插件不提供连接测试	This plugin does not provide a connection test
该插件不支持清除数据	This plugin does not support clearing data
请先停用插件再清除数据	Disable the plugin before clearing its data
请输入插件名称以确认清除	Enter the plugin name to confirm clearing its data
插件响应超时	Plugin response timed out
插件处理失败	Plugin processing failed
连接测试失败	Connection test failed
插件启用失败	Failed to enable the plugin
插件停用失败	Failed to disable the plugin
清除插件数据失败	Failed to clear plugin data
没有找到该产品的用料表	No bill of materials found for this product
该助手尚未开启工具调用	Tool use is not enabled for this assistant
尚未配置模型。工具调用需要管理员先设置内网或云端模型。	No model is configured. Tool use requires a company administrator to set up an internal or cloud model first.
没有可用的工具：请检查助手选择的工具、插件启用状态和云端发送设置	No tools are available. Check the assistant's selected tools, plugin status, and cloud sending settings
模型配置已变化，请重新提问	The model configuration has changed. Ask your question again
助手配置已变化，请重新提问	The assistant configuration has changed. Ask your question again
模型服务拒绝了带工具的请求，请确认所选模型和接口支持工具调用	The model service rejected the request with tools. Check that the selected model and interface support tool use
币种无效	Invalid currency
使用云端模型时，助手暂时用不了这些插件的工具：	While a cloud model is used, the assistant cannot use the tools of these plugins: 
。如需使用，请到“插件”页勾选“允许把本插件的数据发送给云端模型”。	. To use them, tick "Allow this plugin's data to be sent to a cloud model" on the Plugins page.
模型在工具次数用完后仍想继续查询，没有给出结论。请把问题问得更具体，或调高“最多调用工具的轮数”。	The model still wanted to look things up after using all its tool steps and gave no conclusion. Ask a more specific question, or raise "Maximum tool rounds".
模型回答被截断，未保存为有效答案。请缩小问题范围。	The model's answer was cut off and was not saved as a valid answer. Narrow the scope of your question.
模型没有给出最终回答	The model did not provide a final answer
资料权限在检索期间发生变化	Document permissions changed during retrieval
一次最多调用 4 个工具，请分步调用	Use at most 4 tools at a time. Split them into separate steps
没有这个工具，只能调用已提供的工具	This tool does not exist. Only the provided tools can be used
工具参数不是有效的 JSON 对象	The tool arguments are not a valid JSON object
为防止内部数据外泄，本次任务在读取内部数据后不能再调用对外工具	To prevent internal data from leaking, this task cannot use external tools after reading internal data
隐私盾：企业管理员已停止向云端模型发送。要恢复，请管理员到“AI 隐私盾”页操作	AI Privacy Shield: an administrator has stopped sending to the cloud model. It can be allowed again on the AI Privacy Shield page
隐私盾：客户和供应商的名称没有读到，没有发送。请稍后再试；一直这样时请管理员看“AI 隐私盾”页	AI Privacy Shield: the customer and supplier names could not be read, so nothing was sent. Try again later; if it goes on, an administrator should look at the AI Privacy Shield page
隐私盾：客户和供应商的名称太多，超出隐私盾能处理的数量，没有发送。请管理员在“AI 隐私盾”页处理	AI Privacy Shield: there are more customer and supplier names than the shield can handle, so nothing was sent. An administrator can change this on the AI Privacy Shield page
隐私盾：这个会话里要遮盖的不同名称和数值太多，已阻止。请缩小查询范围，或稍后再试	AI Privacy Shield: this session holds too many different names and values to mask, so it was not sent. Narrow the question, or try again later
隐私盾：内容的层次或条数太多，隐私盾没能检查完，已阻止。请缩小查询范围	AI Privacy Shield: the content has too many parts to be checked completely, so it was not sent. Narrow the question
隐私盾写不进外发账本（磁盘可能满了），没有发送。请管理员检查磁盘空间	The privacy shield cannot write its ledger (the disk may be full), so nothing was sent. An administrator should check the disk space
隐私盾没有开启	The privacy shield is off
连不上隐私盾，没有执行	The privacy shield cannot be reached; nothing was done
隐私盾：参数里有保密内容的原文，不能交给对外工具。请去掉保密内容再试	AI Privacy Shield: the arguments hold confidential text, which cannot go to an external tool. Remove it and try again
隐私盾：请求里有它检查不了的内容（图片、文件、声音或文字以外的数值），已阻止发送	AI Privacy Shield: the request holds content it cannot check (pictures, files, sound or numbers outside text), so it was not sent
 字符），请用更具体的参数缩小范围	 characters). Narrow the scope with more specific arguments
请先添加工具调用验收题	Add tool use acceptance questions first
验收未完成（已运行 	Acceptance check incomplete (completed 
验收题中的工具列表无效	The tool list in the acceptance question is invalid
验收题至少需要一个关键词或一个必须调用的工具	An acceptance question needs at least one keyword or one required tool
验收题数量已达上限	The acceptance question limit has been reached
验收题不存在	Acceptance question not found
回答缺少：	Missing from the answer:
没有成功调用：	Tools not used successfully:
调用了不应调用的工具：	Tools used that should not have been used:
运行失败：	Run failed:
工具调用设置无效	Invalid tool use settings
工具调用设置中的工具列表无效	Invalid tool list in tool use settings
工具调用步数须在 1–12 之间	The number of tool use steps must be in the range 1–12
问题和工具结果超过模型上下文窗口，请缩小问题范围或提高模型上下文配置	The question and tool results exceed the model's context window. Narrow your question or increase the configured context size
模型返回的工具调用格式无效	The model returned an invalid tool use format
模型没有返回有效消息，请检查模型和接口兼容性	The model did not return a valid message. Check model and interface compatibility
云端发送设置无效	Invalid cloud sending settings
模型服务拒绝了带工具结果的后续请求，所选模型或接口的工具调用格式可能与本系统不兼容	The model service rejected the follow-up request containing tool results. The selected model or interface may use a tool use format incompatible with this system
 题）：	 questions):
该助手的已发布版本没有开启工具调用	Tool use is not enabled in this assistant's published version
该版本没有开启工具调用	Tool use is not enabled in this version
已有工具调用验收正在运行，请稍后再试	A tool use acceptance check is already running. Try again later
服务正在停止，请稍后重试	The service is stopping. Try again later
验收运行出错	An error occurred during the acceptance check
没有正在运行的工具调用验收	No tool use acceptance check is running
已开启工具调用，请在“工具调用”页添加验收题并运行验收	Tool use is enabled. Add acceptance questions on the "Tool use" page and run an acceptance check
尚未运行工具调用验收	No tool use acceptance check has been run
工具调用验收正在运行	A tool use acceptance check is running
内容、工具、模型或程序版本发生变化，请重新运行工具调用验收	The content, tools, model, or application version has changed. Run the tool use acceptance check again
最近一次工具调用验收没有完成，请重新运行	The latest tool use acceptance check did not finish. Run it again
工具调用验收已超过 24 小时，请重新运行	The tool use acceptance check is over 24 hours old. Run it again
最近一次工具调用验收未通过	The latest tool use acceptance check failed
验收对象无效	Invalid acceptance check target
MCP 连接不存在	MCP connection not found
连接标识须为 1–20 位小写字母、数字或连字符，并以字母开头	The connection ID must be 1–20 lowercase letters, digits, or hyphens and start with a letter
连接标识已存在	This connection ID already exists
MCP 连接数量已达上限	The MCP connection limit has been reached
连接在保存期间发生变化	The connection changed while saving
连接在授权期间发生变化	The connection changed during authorization
连接状态无效	Invalid connection status
请刷新连接并确认工具接口只读	Refresh the connection and confirm that the tool interface is read-only
工具权限无效	Invalid tool permissions
工具未声明只读或定义已变化	The tool is not declared read-only, or its definition has changed
写操作只能在审批通过后执行	Write operations can run only after approval
申请人已不在本企业，不能代其执行	The requester is no longer in this company. The operation cannot run on their behalf
工具或插件在申请之后发生了变化，请驳回后重新申请	The tool or plugin has changed since the request. Reject it and submit a new request
你有太多申请在等待审批，请等处理后再提交	You have too many requests awaiting approval. Wait for them to be processed before submitting more
申请不存在	Request not found
该申请已被处理、撤回或已过期	This request has already been processed, withdrawn, or expired
该申请不在待核对状态	This request is not awaiting verification
请说明这次操作是否已经生效	Indicate whether this operation has taken effect
服务在执行期间停止，结果未知，请到业务系统核对	The service stopped during execution, so the result is unknown. Check the business system
插件没有在限定时间内返回，结果未知，请到业务系统核对	The plugin did not respond within the time limit, so the result is unknown. Check the business system
执行过程出错，结果未知，请到业务系统核对	An error occurred during execution, so the result is unknown. Check the business system
人工核对（	Manual verification (
一次任务最多提交 3 个审批申请	Submit at most 3 approval requests per task
没有这个物料编码	This material code does not exist
单次任务用量上限须为 0（不限）或 5000–10000000 之间的整数	The usage limit per task must be 0 (unlimited) or an integer in the range 5000–10000000
助手或模型在等待确认期间发生了变化，请重新提问	The assistant or model changed while awaiting confirmation. Ask your question again
这次任务已经确认继续 3 次，仍超出用量上限，任务停止。请缩小问题范围。	This task was confirmed to continue 3 times but still exceeds the usage limit, so it has stopped. Narrow the scope of your question.
没有可以继续的任务：可能已经继续过、已放弃或已过期	No task can be continued. It may have already continued, been abandoned, or expired
等待确认超过 30 分钟，任务已作废，请重新提问	The task expired after waiting over 30 minutes for confirmation. Ask your question again
检查点需要同时提供序号和校验值	Provide both a sequence number and a checksum for the checkpoint
检查点的序号或校验值格式无效	Invalid checkpoint sequence number or checksum format
校验账本	Verify ledger
实施维护账号只能使用插件、诊断和维护功能	Maintenance staff accounts can only use plugin, diagnostic, and maintenance features
需要企业管理员或实施维护权限	Company administrator or maintenance staff permissions are required
是否允许发送到云端模型由企业管理员决定	The company administrator decides whether sending to cloud models is allowed
需要审批权限	Approval permissions are required
不能审批自己提交的申请，请由其他审批人或企业管理员处理	You cannot approve your own request. Ask another approver or company administrator to process it
审批人名单无效，最多 20 人	Invalid approver list. The limit is 20 people
审批人须是本企业的编辑者或普通成员	Approvers must be editors or members of this company
实施维护：安装配置插件和排障，不能查看资料与对话	Maintenance staff: install and configure plugins and troubleshoot issues; cannot view documents or conversations
实施维护	Maintenance staff
数据来源未就绪：	Data source not ready:
（没有启用提供这类数据的插件）	(No plugin providing this type of data is enabled)
（有多个来源，需要指定用哪一个）	(Multiple sources are available. Specify which one to use)
（指定的来源当前不可用）	(The specified source is currently unavailable)
数据来源读取失败	Failed to read the data source
数据来源在读取期间发生变化	The data source changed while reading
数据来源返回了不支持的内容	The data source returned unsupported content
数据来源返回的内容过大	The content returned by the data source is too large
数据类别名称无效	Invalid data category name
所选插件未启用或不提供这类数据	The selected plugin is disabled or does not provide this type of data
配置文件内容无效	Invalid configuration file contents
这不是知筑的配置文件	This is not a 知筑 configuration file
配置文件的格式版本不受支持	This configuration file format version is not supported
情况在预览之后发生了变化，请重新预览	The state has changed since the preview. Preview again
请先预览再导入	Preview before importing
请填写目标版本，例如 0.26.0	Enter the target version, for example 0.26.0
导出插件配置失败	Failed to export plugin configuration
读取插件配置失败	Failed to read plugin configuration
导入插件配置失败	Failed to import plugin configuration
导入时出错	An error occurred during import
（未启用；需填写密钥并启用，再由企业管理员授权工具）	(Disabled; enter a key and enable it, then have a company administrator authorize the tools)
新建 MCP 连接 	Created MCP connection 
 已存在，未改动	 already exists and was left unchanged
MCP 连接数量已达上限，未创建 	The MCP connection limit has been reached. Not created: 
文件里有一个 MCP 连接的标识或名称无效，已跳过	Skipped an MCP connection in the file because its ID or name is invalid
MCP 连接 	MCP connection 
install 返回的 slots 须与 plugin.json 的 provides 一一对应	The slots returned by install must correspond one-to-one with provides in plugin.json
触发方式无效	Invalid trigger type
时间须为 HH:MM	Time must use HH:MM format
请至少选择一天	Select at least one day
时区无效	Invalid time zone
间隔须为 1–168 小时	The interval must be 1–168 hours
所选事件不存在或插件未启用	The selected event does not exist, or the plugin is disabled
最短间隔须为 10–1440 分钟	The minimum interval must be 10–1440 minutes
企业没有允许普通成员使用定时任务	The company has not allowed members to use scheduled tasks
企业没有允许这个角色使用定时任务	The company has not allowed this role to use scheduled tasks
企业关闭了历史保存，定时任务的结果无处存放	The company has disabled history saving, so scheduled task results cannot be saved
助手不存在、未发布，或已发布版本没有开启工具调用	The assistant does not exist, is unpublished, or has tool use disabled in its published version
助手已删除、未发布，或已发布版本没有开启工具调用	The assistant has been deleted, is unpublished, or has tool use disabled in its published version
每人最多 5 个定时任务	Each person can have at most 5 scheduled tasks
本企业的定时任务数量已达上限	This company's scheduled task limit has been reached
任务已变化，请刷新	The task has changed. Refresh to continue
任务不存在	Task not found
这个任务正在执行	This task is running
超出单次任务用量上限，没有人确认继续，已停止	The task stopped because it exceeded the usage limit per task and no one confirmed continuation
这次的回答没有保存：回答用到了实时个人记录，这类内容不留存	This answer was not saved because it used real-time personal records, which are not retained
执行出错	An error occurred during execution
服务在执行期间停止，这次没有结果	The service stopped during execution. No result is available for this run
所有人已不在本企业，任务已暂停	The task was paused because its owner is no longer in this company
所有人已改为实施维护，任务已暂停	The task was paused because its owner's role changed to maintenance staff
已由企业管理员暂停	Paused by a company administrator
连续 3 次没有成功，已自动暂停。最近一次：	Automatically paused after 3 consecutive unsuccessful runs. Latest result:
插件没有在 events 中声明这个事件	The plugin does not declare this event in events
这个助手的经验条目已达上限，请先删除不用的	This assistant's know-how limit has been reached. Delete unused entries first
运行记录不存在	Run record not found
这次运行用到的资料或工具已不可用，不能用来沉淀经验	The documents or tools used in this run are no longer available, so it cannot be used to capture know-how
模型没有给出可用的内容	The model did not provide usable content
经验不存在	Know-how not found
已生效的经验不能直接修改，请先撤回	Active know-how cannot be edited directly. Withdraw it first
经验已变化，请刷新	The know-how has changed. Refresh to continue
已生效的经验请先撤回再删除	Withdraw active know-how before deleting it
经验的状态已变化，请刷新	The know-how status has changed. Refresh to continue
同时生效的经验最多 8 条，请先撤回不用的	At most 8 know-how entries can be active at once. Withdraw unused entries first
尚未配置模型，不能起草经验	No model is configured, so know-how cannot be drafted
员工接入	Employee onboarding
成员状态	Member status
待激活	Awaiting activation
已激活	Activated
已撤销	Revoked
未发送	Not sent
已提交SMTP	Submitted to SMTP
投递未确认	Delivery unconfirmed
投递结果未知	Delivery result unknown
投递中	Delivering
批量邀请员工	Invite employees in bulk
先创建部门，再上传名单。每批最多300人、1MB；XLSX须只有一个工作表和文本单元格。已有成员和待激活邀请会跳过，不修改现有权限。	Create departments before uploading the list. Each batch supports up to 300 people and 1MB. XLSX files must contain only one worksheet and text cells. Existing members and pending invitations are skipped without changing existing permissions.
固定表头	Required column headers
部门填写已有部门的完整名称。role留空为member；editor可管理全企业资料，请仔细核对。	Enter the full name of an existing department. Leave role blank for member. An editor can manage documents across the company, so check carefully.
名单文件	Employee list file
CSV编码	CSV encoding
预检名单	Validate employee list
核对名单与权限	Check employee list and permissions
预览15分钟有效；确认只生成24小时一次性链接，不自动发邮件。	The preview is valid for 15 minutes. Confirmation only creates single-use links valid for 24 hours; it does not send email automatically.
姓名	Name
部门	Department
处理	Action
创建邀请	Create invitation
跳过已停用成员	Skip disabled members
跳过已有成员	Skip existing members
跳过待激活邀请	Skip invitations awaiting activation
已核对邮箱、部门与角色	I have checked the email addresses, departments, and roles
确认并生成邀请	Confirm and generate invitations
邀请记录	Invitation history
仅显示最近20批，可复制链接交给指定员工。SMTP受理不代表邮件已送达；投递未确认时请先核实，再手动重试。	Only the latest 20 batches are shown. Copy links to share with the designated employees. SMTP acceptance does not confirm delivery. If delivery is unconfirmed, verify it before retrying manually.
批次	Batch
已确认	Confirmed
仅预览	Preview only
发送本批未发送邮件	Send unsent emails in this batch
尚未配置SMTP，请复制激活链接分发。	SMTP is not configured. Copy and distribute the activation links.
一次性激活链接	Single-use activation link
有效至	Valid until
确认撤销此邀请	Confirm revoking this invitation
撤销邀请	Revoke invitation
已核实，允许再次投递	Verified; allow another delivery attempt
重试邮件	Retry email delivery
本批暂无邀请	No invitations in this batch yet
正在核对邀请…	Checking invitation…
接受企业邀请	Accept company invitation
请先退出当前账号，再使用受邀邮箱的密码账号继续。	Sign out of your current account, then sign in using the invited email address and its password.
退出当前账号	Sign out of current account
已有账号，请输入此邮箱的原密码；不会重置密码。	An account already exists. Enter the existing password for this email address; it will not be reset.
登录并继续	Sign in and continue
设置密码（10–128字符）	Set password (10–128 characters)
已核对企业和权限，接受邀请	I have checked the company and permissions and accept the invitation
激活并加入	Activate and join
投递进度	Delivery progress
仅企业管理员可导入员工名单	Only company administrators can import employee lists
返回登录	Return to sign-in
返回员工入口	Back to the employee portal
质量运营	Quality operations
标准答案	Standard answer
数据库接入	Database integration
企业	Company
请先在“助手”页创建助手。	Create an assistant under Assistants first.
检查答案之前，先检查证据	Check the evidence before checking the answer
以下指标只统计已保存的回答，不展示员工问题正文。候选题须人工核对，定时验收不会自动发布助手。	These metrics include only saved answers and do not display employee questions. Candidate questions need manual review. Scheduled acceptance checks do not publish assistants automatically.
已保存回答	Saved answers
无依据拒答	Refusals due to insufficient evidence
检索诊断与对比	Retrieval diagnostics and comparison
比较五种读取方式（如已配置嵌入模型，会调用该服务）	Compare five retrieval methods (calls the embedding service if an embedding model is configured)
检查命中片段	Inspect matched passages
排名与耗时不代表答案正确率。	Rankings and response times do not indicate answer accuracy.
个片段	passages
分数	Score
未命中，请检查解析正文、关键词和资料范围。	No matches. Check the parsed text, keywords, and document scope.
候选验收题	Candidate acceptance questions
从前10份原始资料提取原句作为草稿。它们是回归起点，不能代替独立业务题集。	Extract sentences from the first 10 original documents as drafts. They provide a starting point for regression checks and cannot replace an independent set of business questions.
生成候选题	Generate candidate questions
预期答案（多个关键词用 | 分隔）	Expected answer (separate multiple keywords with |)
已逐题核对问题、原文与预期答案	I have checked each question, its source text, and its expected answer
加入验收题集	Add to acceptance question set
定时回归与告警	Scheduled regression checks and alerts
启用定时验收	Enable scheduled acceptance checks
间隔小时数（1–720）	Interval in hours (1–720)
验收方式	Acceptance check method
仅检索	Retrieval only
模型回答	Model answer
确认模型验收会消耗配置服务的额度	Confirm that model-based acceptance checks consume the configured service's quota
保存定时设置	Save schedule settings
下次执行	Next run
失败告警在运营设置查看；配置HTTPS告警投递后也会发送到该地址。	View failure alerts in operations settings. If HTTPS alert delivery is configured, alerts are also sent to that address.
资料责任人与复核	Document owners and reviews
资料	Documents
责任人	Owner
下次复核日期	Next review date
已核对当前资料版本	I have checked the current document version
保存复核记录	Save review record
当前版本已复核	Current version reviewed
当前版本待复核	Current version awaiting review
需要编辑权限	Editor permissions are required
知识与数据	Knowledge and data
知识与接入	Knowledge and integrations
助手办事	Assistant actions
工具调用	Tool use
审批	Approval
定时任务	Scheduled tasks
经验	Know-how
插件	Plugins
公司管理	Company management
员工管理	Employee management
聊天软件	Chat apps
升级与诊断	Upgrades and diagnostics
企业知识助手	Company knowledge assistant
确认管理员交接	Confirm administrator handover
增加管理员后可交接原管理员权限。企业必须至少保留一位管理员。	Add an administrator before transferring the original administrator's permissions. The company must retain at least one administrator.
将此成员设为管理员	Make this member an administrator
将此管理员改为资料编辑者	Change this administrator to a document editor
你的当前密码	Your current password
确认变更	Confirm change
处理本地编辑冲突	Resolve local edit conflict
允许下次同步覆盖此资料的本地编辑；保留本地内容则不要确认	Allow the next sync to overwrite local edits to this document. Do not confirm if you want to keep the local content
确认以来源为准	Confirm using the source version
来源同步	Source sync
开始使用	Get started
知识连接设置	Knowledge connection settings
跟随来源的更新与删除	Follow source updates and deletions
先在知识连接设置中保存HTTP服务。该服务须提供只读 /changes 游标接口。同步不会执行来源中的命令。	Save an HTTP service in knowledge connection settings first. The service must provide a read-only /changes cursor endpoint. Sync does not execute commands in the source.
新资料默认仅管理员可读且禁止云端发送。更新后旧发布来源立即失效；请重新核对权限、验收并发布。本地编辑冲突会停止该批同步，不覆盖人工修改。	New documents are readable only by administrators and cannot be sent to the cloud by default. Updates immediately invalidate previously published sources. Check permissions again, run acceptance checks, and publish. Local edit conflicts stop the sync batch without overwriting manual changes.
启用定时同步	Enable scheduled sync
间隔小时数	Interval in hours
已确认 /changes 接口只读，并允许按计划读取该来源	I have confirmed that /changes is read-only and allow this source to be read on schedule
保存同步设置	Save sync settings
立即同步一批	Sync one batch now
状态	Status
已关联记录	Linked records
最近更新	Last updated
刷新状态	Refresh status
请先创建助手。	Create an assistant first.
需要管理员权限	Administrator permissions are required
正在检索并生成回答…	Retrieving information and generating an answer…
回答中断，请重试	The answer was interrupted. Try again
正在查询数据并生成回答，可能需要一些时间…	Querying data and generating an answer. This may take some time…
这次任务已经用了 	This task has used 
，继续最多还需要约 	, and continuing may require up to approximately 
，超过了单次上限 	, exceeding the per-task limit of 
。要继续吗？	. Continue?
继续	Continue
到此为止	Stop here
这次回答提交了 	This answer submitted 
 个需要审批的操作，管理员批准前不会执行。	 operations for approval. They will not run until an administrator approves them.
查看我的申请	View my requests
查询过程	Query activity
已提交审批，尚未执行	Submitted for approval; not yet executed
成功	Succeeded
未执行或失败	Not executed or failed
回答由模型根据以上查询结果生成，没有逐句核对，请对照结果确认数字。	The model generated this answer from the query results above without checking each sentence. Verify the numbers against the results.
已停止本次回答，可修改问题后重试。	This answer was stopped. Edit your question and try again.
有帮助	Helpful
需要改进	Needs improvement
撤回反馈	Withdraw feedback
重新回答	Answer again
知筑 · 企业助手	知筑 · Company assistant
知筑 企业助手	知筑 Company assistant
账号安全	Account security
企业内部知识服务	Internal company knowledge service
把问题交给<br>企业的知识。	Let your company's knowledge<br>answer your questions.
使用已加入企业的账号登录。新成员请先用邀请码注册。	Sign in with an account that has joined the company. New members register with an invitation code first.
管理与维护	Administration and maintenance
已发布的助手	Published assistants
配置仅企业管理员可见。	Only company administrators can view the configuration.
等待助手发布	Waiting for an assistant to be published
管理员完成资料导入与验收后，助手会出现在这里。	The assistant will appear here after an administrator imports documents and completes acceptance checks.
查看引用来源	View citation sources
追踪	Trace
向助手提问	Ask the assistant
输入问题，或继续追问…	Enter a question or ask a follow-up…
回答方式	Answer mode
查数据（工具）	Query data (tools)
查看原文	View source text
新对话	New conversation
停止回答	Stop answer
我的历史记录	My history
搜索我的问题	Search my questions
搜索历史	Search history
加载更早记录	Load earlier records
加载工具查询记录	Load tool query history
删除我的历史	Delete my history
业务查询（只读）	Business queries (read-only)
这里的查询结果来自业务系统，直接显示给你，不经过回答模型。	These query results come directly from the business system and are displayed without passing through the answer model.
工具	Tools
查询	Query
运营与连接	Operations and connections
管理请求额度、历史保留和经过核对的业务工具。	Manage request quotas, history retention, and verified business tools.
用量与保密	Usage and confidentiality
今日请求（包含失败与验收）；非金额或 token 预算。	Today's requests, including failures and acceptance checks; not a monetary or token budget.
每日请求上限	Daily request limit
最大并发	Maximum concurrency
每分钟回答模型调用上限	Maximum answer model calls per minute
每分钟嵌入查询上限	Maximum embedding queries per minute
历史与追踪保留天数（0 为不自动删除）	History and trace retention in days (0 disables automatic deletion)
保存新的问答历史	Save new question-and-answer history
缩短保留期会删除过期问答与追踪。不会删除资料、发布版本或备份；不代表磁盘安全擦除。	Shortening the retention period deletes expired questions, answers, and traces. It does not delete documents, published versions, or backups, and is not secure disk erasure.
保存策略	Save policy
只读 MCP 连接	Read-only MCP connections
一家企业可以配置多个 MCP 连接，在专门的页面管理地址、密钥和工具授权。	A company can configure multiple MCP connections. Manage addresses, keys, and tool authorization on the dedicated page.
已启用	Enabled
已授权工具	Authorized tools
还没有连接。	No connections yet.
管理 MCP 连接	Manage MCP connections
请求追踪	Request traces
今日失败	Today's failures
不记录问题、答案、参数或密钥正文。	Question text, answers, arguments, and key contents are not recorded.
刷新	Refresh
类型	Type
时间	Time
已停止，没有继续。	Stopped without continuing.
此回答使用的资料或工具已不可用或权限已变更，内容已隐藏。	The content is hidden because the documents or tools used for this answer are no longer available or their permissions have changed.
策略已保存	Policy saved
人工审定标准答案	Human-reviewed standard answers
固定问题，给出核对过的回答	Provide verified answers to fixed questions
问题或别名精确匹配时，直接使用人工审核答案。原文变化、删除、过期或撤权会使答案失效；审核后仍需助手验收发布。	When a question or alias matches exactly, the human-reviewed answer is used directly. Changes, deletion, expiration, or revoked access to the source text invalidate the answer. The assistant must still pass acceptance checks and be published after review.
标准问题	Standard question
其他问法（每行一个）	Alternative phrasings (one per line)
标准答案（无需引用编号）	Standard answer (no citation numbers needed)
依据资料	Supporting documents
支持答案的原句	Source sentences supporting the answer
保存待审核草稿	Save draft for review
查看原文以复制依据	View source text to copy supporting evidence
已保存答案	Saved answers
已审核，等待或已随助手发布	Reviewed; awaiting publication or published with the assistant
待审核或来源已失效	Awaiting review or source invalidated
已核对回答与原文，确认审核	I have checked the answer against the source text and confirm the review
审核答案	Review answer
确认撤销标准答案	Confirm revoking the standard answer
撤销答案	Revoke answer
请先创建助手和原始资料。	Create an assistant and original documents first.
企业数据接入	Company data integration
让员工查询获准的业务数据	Let employees query authorized business data
先连接 PostgreSQL，再选择字段和访问范围。审核后的数据集进入助手草稿，通过验收并发布后，员工才能提问查询。	Connect to PostgreSQL, then select fields and access scope. Reviewed datasets enter the assistant's draft. Employees can query them only after acceptance checks pass and the assistant is published.
连接数据库	Connect to database
连接名称	Connection name
主机	Host
端口	Port
数据库名称	Database name
专用只读账号	Dedicated read-only account
数据库密码	Database password
验证TLS证书（远程连接必选）	Verify TLS certificate (required for remote connections)
私有证书颁发机构	Private certificate authority
保存连接	Save connection
已有连接	Existing connections
结构化文件	Structured files
读取表结构	Read table schema
确认停用并撤销关联数据查询	Confirm disabling and revoking related data queries
停用连接	Disable connection
尚无连接，先填写上方表单。	No connections yet. Complete the form above first.
选择业务字段	Select business fields
连接	Connection
数据表	Data table
估算记录数	Estimated record count
只实时查询，不将整表向量化。	Queries run in real time; the entire table is not vectorized.
用于哪个助手	Assistant to use
数据集名称	Dataset name
查询关键词（逗号分隔）	Query keywords (comma-separated)
稳定排序键	Stable sort key
勾选允许输出的字段，并填写业务名称。	Select fields allowed in the output and enter their business names.
业务名称	Business name
仅本人（邮箱匹配）	Self only (email match)
所在部门	Own department
全企业	Entire company
邮箱或部门对应列	Email or department column
部门映射（部门范围时填写）	Department mapping (required for department scope)
请先在员工管理中建立部门。	Create departments in employee management first.
共享表的企业标识列（独立表可留空）	Company ID column in shared tables (leave blank for a dedicated table)
本企业在该列中的值	This company's value in that column
数据密级	Data classification
机密：仅本地模型	Confidential: local models only
内部：可使用已批准模型	Internal: approved models allowed
保存数据集草稿	Save dataset draft
读取连接的表结构后，在此选择数据表。	Read the connection's table schema, then select a table here.
数据集审核与试查	Dataset review and test queries
已审核	Reviewed
待审核	Awaiting review
字段	Fields
范围	Scope
企业筛选	Company filter
未设置：请确认此表仅包含本企业数据	Not set: confirm that this table contains only this company's data
已核对字段、身份映射和企业范围，允许进入助手草稿	I have checked the fields, identity mappings, and company scope and allow this dataset into the assistant's draft
审核数据集	Review dataset
查询方式	Query method
前20条	First 20 records
记录数	Record count
数值求和	Sum values
求和字段	Field to sum
以您自己的身份和部门试查。发布仍需到“助手”页完成验收。	Test queries use your own identity and department. Complete acceptance checks under Assistants before publishing.
确认删除数据集并撤销查询	Confirm deleting the dataset and revoking queries
删除数据集	Delete dataset
尚未创建数据集。	No datasets created yet.
排队	Queued
执行中	Running
待核对	Pending verification
草稿已生成	Draft generated
失败	Failed
暂无任务	No tasks
运行诊断	Run diagnostics
单实例数据库就绪	Single-instance database ready
本机模式	Local mode
回答模型	Answer model
云端 API	Cloud API
本地 / 内网	Local / intranet
未配置	Not configured
当前配置生成测试已通过	The current configuration passed the generation test
请在模型页面执行生成测试	Run a generation test on the model page
邮件服务	Email service
已配置	Configured
未配置，可用密码修改与本机管理员恢复	Not configured; password changes and local administrator recovery are available
文件任务	File tasks
此页检查配置和本地状态，不自动调用付费接口。真实企业题集验收仍在助手发布页面执行。	This page checks configuration and local status without automatically calling paid APIs. Run acceptance checks with real company question sets on the assistant publishing page.
每日token预算	Daily token budget
每次调用预留token	Reserved tokens per call
每日估算金额上限（百万分之一货币单位）	Daily estimated cost limit (millionths of a currency unit)
每千token估算费率（同单位）	Estimated rate per 1,000 tokens (same unit)
Token 与估算金额预算	Token and estimated cost budgets
覆盖问答、Wiki与回归的生成调用；不覆盖嵌入或外部工具费用。未知用量和失败按预留计费。估算不是供应商账单或绝对费用保证。	Covers generation calls for Q&A, Wiki and regression tests, excluding embedding and external tool costs. Unknown usage and failed calls are charged against the reservation. Estimates are not provider bills or guarantees of absolute cost limits.
估算金额单位	Estimated cost unit
启用预算准入	Enable budget-based admission
保存预算	Save budget
本地告警中心	Local alert center
已配置外部投递；失败最多尝试3次，接收端需按事件ID去重。	External delivery is configured, with up to 3 attempts on failure. Recipients must deduplicate by event ID.
仅本机留存告警；尚未连接外部投递渠道。	Alerts are stored locally only; no external delivery channel is connected.
向量索引失败	Vector indexing failed
文件解析失败	File parsing failed
待处理导入达到上限	Pending imports reached the limit
自动备份失败	Automatic backup failed
预算不足	Insufficient budget
实际用量超过预留	Actual usage exceeded the reservation
确认告警	Acknowledge alert
暂无告警	No alerts
自动备份状态	Automatic backup status
已配置；按服务器设定周期执行并校验恢复。	Configured; backups run on the server's schedule and are checked for successful restoration.
未配置，请按部署说明设置备份目录和口令。	Not configured. Set the backup directory and passphrase as described in the deployment instructions.
最近成功	Last success
最近备份失败，请检查磁盘与配置。	The latest backup failed. Check the disk and configuration.
邮箱服务已配置。	Email service is configured.
未配置邮箱时，员工可联系企业管理员获取一次性密码恢复链接。	If email is not configured, employees can contact a company administrator for a one-time password recovery link.
修改密码	Change password
当前密码	Current password
新密码（10–128字符）	New password (10–128 characters)
修改后所有会话退出，需要重新登录。无需邮箱服务。	Changing the password signs out all sessions. Sign in again. No email service is required.
登录会话	Login sessions
连续30分钟无操作自动退出。	Automatically sign out after 30 minutes of inactivity.
当前会话	Current session
其他会话	Other sessions
最近活动	Last activity
退出此会话	Sign out this session
退出所有会话	Sign out all sessions
重置密码并退出旧会话	Reset password and sign out existing sessions
确认验证邮箱	Confirm email verification
申请重置链接	Request reset link
当前邮箱已验证	Current email verified
验证当前登录账号的邮箱	Verify the email for the signed-in account
发送邮箱验证链接	Send email verification link
操作完成，请重新登录。	Done. Sign in again.
已退出所选会话。	The selected session has been signed out.
如账号存在且邮件可投递，将收到15分钟有效的链接。	If the account exists and email can be delivered, you will receive a link valid for 15 minutes.
企业SSO登录	Company SSO sign-in
请输入管理员提供的企业标识，前往公司身份提供方登录。	Enter the company identifier provided by your administrator to sign in through your company's identity provider.
企业标识	Company identifier
继续企业登录	Continue to company sign-in
账号密码登录	Sign in with a password
从第一份资料开始	Start with your first document
名单和密码即可登录。数据库、邮箱和SSO都是按需连接；没有模型时也可以检索原文。	Employees on the list can sign in with a password. Connect databases, email and SSO as needed; you can search source text without a model.
创建企业管理员	Create company administrator
管理员登录	Administrator sign-in
企业名称	Company name
密码（至少10字符）	Password (at least 10 characters)
创建并继续	Create and continue
已有账号，直接登录	Sign in with an existing account
创建新企业账号	Create a new company account
此账号没有管理员企业，请使用员工入口。	This account does not administer a company. Use the employee portal.
1. 先试用，再放入真实资料	1. Try it first, then add real documents
虚构示例会建立独立助手，包含示例资料和验收题，需在“助手”页验收发布。不会替换现有助手。	The fictional example creates a separate assistant with sample documents and acceptance questions. Run acceptance checks and publish it under Assistants. It will not replace existing assistants.
创建虚构示例助手	Create fictional example assistant
正式助手名称	Production assistant name
它负责回答什么问题	What questions will it answer?
上传文件、核对原文和设置资料范围	Upload files, verify source text and set document scope
2. 选择回答模型（可稍后配置）	2. Choose an answer model (can be configured later)
查找本机Ollama已有模型	Find existing models in local Ollama
本机已有模型	Existing local models
运行位置	Runtime location
本地或内网	Local or intranet
批准的云端API	Approved cloud API
服务地址	Service URL
模型名称	Model name
API密钥（本地可空；不回显）	API key (optional for local models; never displayed again)
保存模型	Save model
发送固定虚构测试文本，确认会消耗模型额度	Send fixed fictional test text and confirm that this uses model quota
验证生成与引用	Verify generation and citations
当前配置已通过生成测试。	The current configuration passed the generation test.
当前配置尚未通过生成测试。	The current configuration has not passed the generation test.
3. 接入员工和业务数据	3. Connect employees and business data
导入员工名单，生成密码激活链接	Import an employee list and generate password activation links
连接PostgreSQL或上传个人记录表	Connect PostgreSQL or upload a personal records table
停用离职员工或恢复密码	Disable former employees or reset passwords
4. 验收后发布	4. Publish after acceptance checks
生成候选题、诊断检索、安排定时回归	Generate candidate questions, diagnose retrieval and schedule regression tests
已有发布版本	A published version exists
到“助手”页运行验收并审核发布	Run acceptance checks and review publication under Assistants
检查备份、额度和运行状态	Check backups, quota and runtime status
虚构员工示例	Fictional employee example
已完成当前步骤。	The current step is complete.
部门权限与企业登录	Department permissions and company sign-in
员工批量接入	Bulk employee onboarding
仅企业管理员可管理部门和SSO。	Only company administrators can manage departments and SSO.
部门与成员	Departments and members
部门限制用于员工。管理员和编辑者管理全企业资料。员工属于多个部门时取并集；仅管理层可见的资料仍不对员工开放。	Department restrictions apply to employees. Administrators and editors manage documents across the company. Employees in multiple departments receive the union of those departments' access; management-only documents remain unavailable to employees.
新部门名称	New department name
创建部门	Create department
保存部门成员	Save department members
停用部门	Disable department
尚无部门	No departments yet
资料的部门范围	Department scope for documents
部门全部取消勾选但保留限制时，员工均不可见。停用部门不会扩大资料权限。保存会使旧索引和发布验收失效，请重新验收。	If all departments are unchecked while restrictions remain enabled, no employees can view the documents. Disabling a department does not expand document access. Saving invalidates the previous index and publishing acceptance checks; run acceptance checks again.
部门限制	Department restrictions
未限制部门	No department restrictions
启用部门限制	Enable department restrictions
保存资料范围	Save document scope
先添加资料	Add documents first
授权码 + PKCE，仅RS256。按提供方的issuer和sub绑定已有成员，不按邮箱自动合并，不自动提升角色。支持client_secret_post或无客户端密钥的PKCE；配置变化撤销旧SSO会话。	Authorization code + PKCE, RS256 only. Bind existing members using the provider's issuer and sub; no automatic merging by email or role promotion. Supports client_secret_post or PKCE without a client secret. Configuration changes revoke existing SSO sessions.
回调地址	Callback URL
企业登录标识	Company sign-in identifier
启用SSO	Enable SSO
提供方网络	Provider network
公网	Public network
内网／本机测试	Intranet / local testing
新客户端密钥（留空保留）	New client secret (leave blank to keep existing)
清除已存客户端密钥	Clear saved client secret
已保存加密密钥	Encrypted secret saved
未保存客户端密钥	No client secret saved
保存SSO设置	Save SSO settings
SSO身份绑定	SSO identity binding
提供方用户sub（不是邮箱）	Provider user sub (not email)
已有成员	Existing member
绑定身份	Bind identity
撤销绑定	Revoke binding
停用此部门？资料限制仍保留。	Disable this department? Document restrictions will remain.
导入个人记录文件	Import personal records file
CSV/XLSX，单工作表，首行为字段名，最多1MB和5000行。记录单独存储，按数据集的本人或部门范围查询。	CSV/XLSX, one worksheet, with field names in the first row; up to 1MB and 5000 rows. Records are stored separately and queried within the dataset's self-only or department scope.
记录文件	Records file
文本编码	Text encoding
预览字段与前三行	Preview fields and the first three rows
条记录	records
新增或替换已有文件	Add a file or replace an existing file
新增数据源	Add data source
已核对内容；替换会撤销旧数据集审核和旧发布来源，须重新审核发布。	I have verified the content. Replacing it revokes the previous dataset approval and published sources; review and publish again.
确认保存记录	Confirm and save records
来源已变化	Source changed
待生成	Pending generation
企业 Wiki	Company Wiki
员工问答	Employee Q&A
先登录企业账号	Sign in to a company account first
前往登录	Go to sign-in
检查知识页面	Check knowledge pages
＋ 整理新主题	＋ Organize a new topic
来源记录缺失或格式损坏，请重新选择资料生成。	Source records are missing or malformed. Select documents again to generate.
来源已变化、删除、过期或撤权，请核对后重新生成。	Sources have changed, been deleted, expired or had access revoked. Verify them and regenerate.
正文为空，请检查生成任务。	The body is empty. Check the generation task.
正文没有来源编号，请补充并核对引用。	The body has no source numbers. Add and verify citations.
存在越界来源编号，请修正引用。	Some source numbers are out of range. Correct the citations.
此段可能缺少引用，请人工核对。	This paragraph may be missing a citation. Check it manually.
存在同名主题，请比较适用范围；不会自动合并。	A topic with the same name exists. Compare their scopes; they will not be merged automatically.
知识页面检查	Knowledge page check
只检查结构与来源状态，不判断事实真伪，也不会自动修改页面。结果是检查时的快照；资料变化后请重新检查。	Checks structure and source status only, without judging factual accuracy or automatically modifying pages. Results reflect the time of the check; check again after documents change.
已检查页面：	Pages checked:
问题提示：	Issues:
行 	Line 
本次未发现规则范围内的问题，仍需人工核实事实与引用。	No issues were found within the checked rules. Facts and citations still need manual verification.
还没有助手	No assistants yet
知识正在整理中	Knowledge is being organized
审核并发布的知识页面会显示在这里。	Reviewed and published knowledge pages will appear here.
把资料整理成知识	Organize documents into knowledge
选择一个主题与来源。模型生成带编号引用的草稿，审核后再发布，不修改原始资料。	Select a topic and sources. The model generates a draft with numbered citations for review before publishing. Original documents are not modified.
页面主题	Page topic
例如：新员工差旅与报销指南	Example: Travel and reimbursement guide for new employees
来源变化后自动生成新草稿（消耗模型额度，仍需审核）	Automatically generate a new draft when sources change (uses model quota; review is still required)
生成 Wiki 草稿	Generate Wiki draft
来源资料（1–12 份，合计不超过 600000 字符）。长资料会分段多次调用模型并计入预算，可查看进度或取消。	Source documents (1–12 documents, up to 600000 characters in total). Long documents are split across multiple model calls and count against the budget. You can view progress or cancel.
管理员	Administrator
请先在“助手”页导入资料。	Import documents under Assistants first.
企业知识页面	Company knowledge pages
员工可见需两步：审核此页面，再到“助手”页重新验收并发布。	Two steps are required for employees to see this page: review the page, then rerun acceptance checks and publish the assistant under Assistants.
来源已更新、删除、过期或权限变化。旧页面已停止提供给员工，请重新生成并审核。	Sources have been updated, deleted, expired or had permissions changed. The old page is no longer available to employees. Regenerate and review it.
生成任务	Generation task
排队中	Queued
生成中	Generating
失败，可重新生成	Failed; you can regenerate
次模型调用；已读取	model calls; characters read:
字符	characters
取消生成任务	Cancel generation task
查看已审核版本	View reviewed version
归档页面	Archive page
任务完成后会显示草稿。	The draft will appear when the task is complete.
来源与依据	Sources and evidence
查看当前原文	View current source text
来源已不可用	Source unavailable
相关页面	Related pages
编辑草稿	Edit draft
页面标题	Page title
正文（保留 [1] 等引用编号）	Body (keep citation numbers such as [1])
来源变化后自动生成新草稿	Automatically generate a new draft when sources change
保存人工修改	Save manual edits
来源变化后自动生成草稿（需人工审核）	Automatically generate drafts when sources change (manual review required)
保存自动维护设置	Save automatic maintenance settings
已逐项核对来源、事实和保密范围，确认可用于员工知识库	I have checked each source, fact and confidentiality restriction and confirmed this can be used in the employee knowledge base
审核此版本	Review this version
更新来源并重新生成	Update sources and regenerate
会替换当前草稿；已审核版本保留。生成期间若有人编辑，结果不会覆盖其修改。	Replaces the current draft and keeps the reviewed version. Edits made during generation will not be overwritten by the result.
重新生成草稿	Regenerate draft
来源资料	Source documents
支持这条知识的原句	Original sentence supporting this knowledge
保存草稿	Save draft
需要管理员或编辑者权限。	Administrator or editor permissions required.
先上传并核对原文，再整理关系、术语与 Wiki。	Upload and verify source text first, then organize relationships, terms and Wiki.
请先创建助手	Create an assistant first
自动：按问题选择SQL、原文、关系或摘要	Automatic: select SQL, source text, relationships or summaries based on the question
RAG · 查原文与已审核 Wiki	RAG · Search source text and reviewed Wiki
GraphRAG · 查关系及原文	GraphRAG · Search relationships and source text
Ontology · 统一术语后查资料	Ontology · Normalize terms, then search documents
LLM Wiki · 只查已审核词条	LLM Wiki · Search reviewed entries only
组合使用四种方式	Combine all four methods
让知识有出处，也有关联	Keep knowledge traceable and connected
同一份原文可以用于检索、关系图谱、业务概念和 Wiki。审核后仍需到“助手”页验收并发布，员工才会使用新的配置。	The same source text can support retrieval, relationship graphs, business concepts and Wiki. After review, run acceptance checks and publish under Assistants before employees can use the new configuration.
助手如何读取知识	How the assistant reads knowledge
保存读取方式	Save reading method
原文与 Wiki	Source text and Wiki
 份原文。展开查看，复制支持概念或关系的原句。	 source texts. Expand to view and copy the original sentences supporting a concept or relationship.
上传和管理资料	Upload and manage documents
生成与审核 Wiki	Generate and review Wiki
仅管理员/编辑者	Administrators/editors only
按资料权限	Follow document permissions
导入来源：	Import source:
本体与关系	Ontology and relationships
部分原文已变化，请重新核对。	Some source text has changed. Verify it again.
结构已审核；仍需助手验收发布。	Structure reviewed; assistant acceptance checks and publishing are still required.
结构草稿，尚未用于员工回答。	Structure draft; not yet used for employee answers.
 条依据仍有效。	 pieces of evidence remain valid.
添加对象类型，例如客户、产品	Add an object type, such as customer or product
类型名称	Type name
对象类型：	Object type:
添加业务概念与别名	Add business concepts and aliases
概念名称	Concept name
别名，用逗号分隔（可选）	Aliases, separated by commas (optional)
业务定义及适用范围	Business definition and scope
删除概念	Delete concept
添加实体，例如某位客户、某件产品	Add an entity, such as a specific customer or product
实体名称	Entity name
对象类型	Object type
实体：	Entity:
连接两个实体，并附原文	Connect two entities and attach source text
起点实体	Start entity
关系，例如供应、属于	Relationship, such as supplies or belongs to
终点实体	End entity
关系说明及适用条件	Relationship description and applicable conditions
删除关系	Delete relationship
图谱最多沿已授权关系扩展两步；概念用于别名检索和业务定义。实体同名不会自动合并。	The graph expands up to two steps along authorized relationships. Concepts support alias searches and business definitions. Entities with the same name are not merged automatically.
我已逐条核对含义、条件和原文依据	I have checked the meaning, conditions and source text evidence for each item
审核当前结构	Review current structure
高级：编辑完整结构	Advanced: edit the complete structure
结构 JSON	Structure JSON
保存并重新审核	Save and review again
通用知识包	Universal knowledge package
导入包含原文、关系、本体和 Wiki 的 JSON 包。先预览，后入库；外部内容和权限不会自动获得本地授权。	Import a JSON package containing source text, relationships, ontology and Wiki. Preview before importing; external content and permissions do not automatically receive local authorization.
选择知识包（最多4MB）	Select knowledge package (up to 4MB)
预览知识包	Preview knowledge package
导出当前助手知识包	Export current assistant's knowledge package
外部 HTTP 检索	External HTTP retrieval
连接实现约定检索接口的系统。结果先预览并导入本地，再按本地流程审核发布。外部变化需重新检索核对，删除连接不会删除已导入资料。	Connect a system that implements the agreed retrieval interface. Preview results and import them locally, then follow the local review and publishing process. Search and verify again after external changes. Removing a connection does not delete imported documents.
配置连接	Configure connection
网络范围	Network scope
内网 / 本机	Intranet / local
公网 HTTPS	Public HTTPS
服务基础地址（不含 /retrieval）	Service base URL (excluding /retrieval)
知识库标识	Knowledge base identifier
访问密钥（留空保留现有值）	Access key (leave blank to keep the current value)
清除已保存密钥	Clear saved key
已保存密钥：	Saved key:
有	Yes
无	No
移除连接	Remove connection
检索问题（将发送到外部系统）	Search question (sent to the external system)
检索并预览	Search and preview
核对导入预览	Verify import preview
30分钟内有效。默认仅管理员/编辑者可读；关系和 Wiki 另需审核。	Valid for 30 minutes. Readable only by administrators/editors by default; relationships and Wiki require separate review.
 个概念，	 concepts,
 条关系，	 relationships,
查看全部导入内容	View all import content
原文的本地访问范围	Local access scope for source text
全体成员（包内限制仍保留）	All members (package restrictions still apply)
已核对原文、派生草稿和访问范围	I have verified the source text, derived drafts and access scope
确认导入	Confirm import
处理中…	Processing…
已完成。需要时请到“助手”页验收发布。	Done. Go to Assistants to run acceptance checks and publish when needed.
请先添加两个实体	Add two entities first
成员状态与恢复	Member status and recovery
邀请员工	Invite employees
在职与离职管理	Manage active and former employees
停用立即撤销会话和本企业访问，保留历史与部门记录。恢复须明确确认，已停用部门不会恢复授权。管理员须先交接角色。	Disabling immediately revokes sessions and access to this company while preserving history and department records. Restoration requires explicit confirmation and does not restore access to disabled departments. Administrators must transfer their role first.
每行：邮箱,active 或 邮箱,disabled	Each line: email,active or email,disabled
也可选择同格式UTF-8 CSV	You can also select a UTF-8 CSV in the same format
预览名单变更	Preview employee list changes
恢复	Restore
停用	Disable
已核对名单，确认执行	I have verified the list and confirm execution
应用状态变更	Apply status changes
成员列表	Member list
在职	Active
已停用	Disabled
确认停用并退出会话	Confirm disabling and signing out sessions
确认恢复原角色及有效部门	Confirm restoring the original role and active departments
验证管理员当前密码	Verify the administrator's current password
生成15分钟一次性链接，由员工自行设置新密码；立即退出旧会话。跨企业账号请走本人邮箱恢复。	Generate a one-time link valid for 15 minutes so the employee can set a new password; existing sessions are signed out immediately. Accounts in multiple companies must use their own email for recovery.
生成密码恢复链接	Generate password recovery link
名单过大	Employee list is too large
每行须为邮箱,active或邮箱,disabled	Each line must be email,active or email,disabled
一次性恢复链接	One-time recovery link
来源不可用，请重新选择	Source unavailable. Select again
包含全部关键词	Contains all keywords
明确无依据拒答	Explicitly decline to answer without evidence
关键词（用 | 分隔；拒答题可留空）	Keywords (separate with |; optional for refusal questions)
验收视角	Acceptance check perspective
当前运行者	Current runner
原成员不可用，请由管理员重新选择	The original member is unavailable. An administrator must select another member
管理员可按普通员工的当前资料权限验收；不会生成该员工的聊天记录。	Administrators can run acceptance checks using an employee's current document permissions. No chat history is created for that employee.
应检索到的原文（可多选）	Source texts that must be retrieved (multiple selections allowed)
禁止出现的原文（可多选）	Source texts that must not appear (multiple selections allowed)
运行中	Running
已中断	Interrupted
通过	Passed
未通过	Failed
已失效	Invalidated
验收任务	Acceptance check task
后台逐题运行，可离开此页。继续中断任务会重试尚未完成的一题，可能再次计费。完成后点击刷新，查看历史和评审材料。	Questions run one by one in the background; you can leave this page. Resuming an interrupted task retries the unfinished question and may incur another charge. When complete, refresh to view history and review materials.
历史版本	Previous versions
模型	Model
检索	Retrieval
尚无任务	No tasks yet
检查关键词、拒答、原文命中和员工权限；不替代人工事实评审。	Checks keywords, refusals, source text matches and employee permissions. Does not replace manual factual review.
预期：无依据拒答	Expected: decline to answer without evidence
员工视角	Employee perspective
运行者视角	Runner perspective
要求命中／禁止来源	Required matches / prohibited sources
刷新历史与评审材料	Refresh history and review materials
来源指标按去重来源对象计算（含原文、Wiki 等），衡量进入生成上下文的候选；要求原文命中时仅直接命中计分。禁止来源同时追溯派生依赖；指标不代表答案事实正确。	Source metrics count deduplicated source objects, including source text and Wiki, to measure candidates included in the generation context. Required source text matches count only direct matches. Prohibited sources also include derived dependencies. These metrics do not indicate factual accuracy of answers.
最近20次验收记录	Last 20 acceptance check records
只保存结果与失败分类，不保存问题、答案正文或模型错误详情。旧记录的失败原因可能未知；关键词不匹配不能直接判定为检索错误。	Only results and failure categories are saved, excluding question text, answer bodies and model error details. Failure reasons may be unknown for older records; a keyword mismatch alone does not establish a retrieval error.
模型测试	Model test
检索测试	Retrieval test
当前发布门禁认可此记录	The current publishing requirements accept this record
不能据此记录直接发布，请检查最新门禁	This record alone does not allow publishing. Check the latest requirements
与当前草稿一致	Matches the current draft
不对应当前草稿	Does not match the current draft
完成于24小时内	Completed within 24 hours
未完成或已超过24小时	Incomplete or more than 24 hours old
题目	Question
规则通过	Passed rule checks
应命中的原文缺失	Required source text missing
出现禁止来源	Prohibited source found
未正确拒答	Incorrect refusal behavior
关键词未命中：检查证据、预期和回答	Keywords not matched: check evidence, expectations and the answer
请求失败：检查模型连接、权限或额度	Request failed: check the model connection, permissions or quota
旧记录未保存具体原因	No specific reason saved in this older record
来源召回率	Source recall
来源精确率	Source precision
检索到	Retrieved
尚无验收记录。	No acceptance check records yet.
人工事实与引用评审	Manual review of facts and citations
管理员可启用发布前人工评审。启用后加密保存最近5次通过的模型回归材料；不代表自动事实核查。	Administrators can enable manual review before publishing. When enabled, materials from the last 5 passed model regression tests are stored encrypted. This does not provide automatic fact-checking.
要求人工评审	Require manual review
保存评审设置（管理员）	Save review settings (administrator)
评审版本	Version under review
当前草稿	Current draft
已核对事实、数字与条件	Facts, numbers and conditions verified
引用支持结论，或无资料时明确说明不足	Citations support the conclusions, or insufficient documents are explicitly acknowledged
未越过职责、保密和无答案边界	Role, confidentiality and no-answer boundaries respected
本次已确认；内容变化后需重新评审。	Confirmed for this review; review again after content changes.
待人工确认	Pending manual confirmation
确认全部题目	Confirm all questions
启用后重新运行所选版本模型测试，且全部通过后才显示评审材料。	After enabling, rerun the model test for the selected version. Review materials appear only when all questions pass.
连接模型	Connect model
选内网模型或云端服务，填好地址、模型名和密钥。	Choose an intranet model or cloud service and enter the URL, model name and key.
去连接	Set up connection
创建助手，放入资料	Create an assistant and add documents
一个助手服务一类问题；上传制度、手册等文件作为它的依据。	Each assistant handles one type of question. Upload policies, manuals and other files as its evidence.
打开助手	Open assistant
验收并发布	Run acceptance checks and publish
写几道标准问答跑一遍，通过后发布，员工才能用。	Write a few reference questions and answers, run checks and publish after they pass so employees can use the assistant.
去发布	Go to publishing
生成邀请码发给同事，或在员工管理里批量导入。	Generate an invitation code for colleagues, or import them in bulk through employee management.
去邀请	Invite employees
按顺序做完这四步，员工就能在员工入口提问了。	Complete these four steps in order so employees can ask questions in the employee portal.
尚未整理摘要	Summary not created yet
摘要生成中	Generating summary
摘要生成失败，可打开检查并重试	Summary generation failed; open it to check and retry
摘要任务已取消，可打开重新整理	Summary task canceled; open it to generate again
摘要尚未生成正文	Summary body not generated yet
来源已变化，摘要需更新	Source changed; summary needs updating
摘要已随助手发布	Summary published with the assistant
摘要已审核，待助手发布	Summary reviewed; awaiting assistant publication
摘要待人工审核	Summary awaiting manual review
关键词检索可用；向量检索尚未启用	Keyword search available; vector search not enabled
向量索引已就绪	Vector index ready
向量索引尚未就绪，请查看上方状态	Vector index not ready; check the status above
资料整理与 AI 读取准备	Document organization and AI reading preparation
原文入库 → 检索片段 → 摘要 Wiki 草稿 → 人工核对 → 验收发布	Store source text → Retrieval chunks → Summary Wiki draft → Manual verification → Acceptance checks and publishing
摘要可选；原文与摘要分别保存。状态不代表内容已经核实。	Summaries are optional and stored separately from source text. Status does not mean the content has been verified.
个检索片段	retrieval chunks
当前原文已发布	Current source text published
当前原文待发布	Current source text awaiting publication
资料已过期	Document expired
超过摘要来源上限，请按主题拆分资料。	The summary source limit is exceeded. Split documents by topic.
查看检索片段	View retrieval chunks
打开摘要 Wiki	Open summary Wiki
生成摘要 Wiki 草稿	Generate summary Wiki draft
导入资料并确认保存后，会在这里显示准备状态。	Preparation status appears here after you import documents and confirm saving.
页码/工作表仅在原文中可识别时显示；原文行号指提取并核对后的文字。表格片段不能替代完整台账统计。	Page numbers and worksheets appear only when identifiable in the source text. Source line numbers refer to extracted and verified text. Table chunks cannot replace calculations over the complete ledger.
个片段；以下显示前 30 个	chunks; showing the first 30
请核对片段是否保留了条件、单位、表头和上下文。	Verify that chunks preserve conditions, units, table headers and context.
每道测试题都需要问题和答案关键词。	Each test question needs both a question and answer keywords.
请至少填写一道验收题。	Enter at least one acceptance question.
把企业需求填清楚，先预览，再创建空白助手。不会自动导入资料或发布。	Describe the company's requirements, preview them, then create an empty assistant. Documents are not imported and the assistant is not published automatically.
1 · 定义用途	1 · Define the purpose
场景模板	Scenario template
内部员工知识	Internal employee knowledge
产品咨询	Product inquiries
售后支持	After-sales support
使用人群	Intended users
职责与回答范围	Responsibilities and answer scope
2 · 准备资料	2 · Prepare documents
资料清单（选填，每行一项，最多30项）	Document list (optional, one item per line, up to 30 items)
这里只记录待准备的资料，不会把清单当作知识正文。不要填写密钥、密码或个人敏感资料。	This only records documents to prepare; the list is not used as knowledge content. Do not enter keys, passwords or sensitive personal documents.
3 · 定义验收问题	3 · Define acceptance questions
至少1题，最多3题；创建后可继续添加。多个答案关键词用 | 分隔，要求全部命中。关键词通过不代表事实或安全验收通过。	At least 1 and at most 3 questions; you can add more after creation. Separate answer keywords with |; all must match. Passing keyword checks does not mean factual or safety acceptance checks have passed.
验收题 	Acceptance question 
（选填）	(optional)
答案关键词	Answer keywords
默认仅允许本机或企业内网模型。创建后需导入真实资料、配置模型、完成回归测试并人工发布。	Only local or company intranet models are allowed by default. After creation, import real documents, configure a model, complete regression tests and publish manually.
检查并预览	Check and preview
只能选择已发布的助手	Only published assistants can be selected
实施维护账号不能使用助手	Maintenance accounts cannot use assistants
实施维护账号不能使用聊天软件接入	Maintenance accounts cannot use chat app links
实施维护账号不能在聊天软件里使用助手	Maintenance accounts cannot use assistants in chat apps
没有这个聊天软件	This chat app does not exist
群聊设置无效	Invalid group chat setting
没有这个行业包	This industry pack does not exist
语言无效	Invalid language
10 秒内没有连上企业微信：	Could not connect to WeCom within 10 seconds: 
请先填写 Bot ID 和 Secret	Enter the Bot ID and Secret first
请在“插件”页面填写 Bot ID 和 Secret	Enter the Bot ID and Secret on the Plugins page
企业微信拒绝了机器人凭据：	WeCom rejected the bot credentials: 
企业微信群机器人返回错误：	The WeCom group robot returned an error: 
已连接企业微信	Connected to WeCom
企业微信未连接	WeCom is not connected
10 秒内没有连上钉钉：	Could not connect to DingTalk within 10 seconds: 
请先填写 Client ID 和 Client Secret	Enter the Client ID and Client Secret first
请在“插件”页面填写 Client ID 和 Client Secret	Enter the Client ID and Client Secret on the Plugins page
钉钉拒绝了应用凭据：	DingTalk rejected the app credentials: 
钉钉没有返回 access_token	DingTalk did not return an access_token
钉钉没有返回连接地址	DingTalk did not return a connection address
钉钉返回错误：	DingTalk returned an error: 
已连接钉钉	Connected to DingTalk
凭据无效：	Invalid credentials: 
凭据无效或本机 IP 不在公众号的白名单里：	Invalid credentials, or this server's IP is not on the Official Account allowlist: 
请先填写 AppID、AppSecret 和令牌	Enter the AppID, AppSecret and token first
请在“插件”页面填写 AppID、AppSecret 和令牌	Enter the AppID, AppSecret and token on the Plugins page
凭据有效，但还没有公网 HTTPS 地址，微信无法把消息送到知筑	The credentials are valid, but without a public HTTPS address WeChat cannot deliver messages to 知筑
凭据有效。服务器地址填 	The credentials are valid. Server URL: 
微信返回错误：	WeChat returned an error: 
需要公网 HTTPS 地址：请先设置 ZHIZHU_PUBLIC_ORIGIN	A public HTTPS address is required. Set ZHIZHU_PUBLIC_ORIGIN first
目前只能回答文字消息。	Only text messages can be answered for now.
插件未通过加载检查，不能启用：	The plugin failed its load check and cannot be enabled: 
只有企业管理员可以把结果推送到群	Only company administrators can push results to groups
所选聊天软件未启用	The selected chat app is not enabled
推送设置无效	Invalid notification setting
行业包	Industry packs
连接中断，正在重试：	Connection lost, retrying: 
连接中断，正在重试	Connection lost, retrying
请打开摘要 Wiki 查看生成进度并核对来源	Open the summary wiki to see progress and check the sources
将重试尚未完成的一题，可能再次计费。继续？	The unfinished question will be retried and may be charged again. Continue?
验收任务已创建，可在回归测试页查看进度。	Acceptance run created. Follow its progress on the regression test page.
原文已保存，摘要任务已建立；请打开摘要 Wiki 核对，尚未发布。	The source text is saved and a summary job has started. Check it in the summary wiki; nothing is published yet.
返回修改	Back to edit
检查邮箱、电话、部分身份号码和凭据模式；未命中不代表没有敏感信息。	Checks for email addresses, phone numbers, some ID numbers and credential patterns. No match does not mean there is no sensitive information.
已核对检测出的信息，同意按机密资料保存（禁止发送云端）	I have checked the flagged information and agree to save it as confidential (never sent to cloud models)
保存后生成摘要 Wiki 草稿（需配置回答模型，人工审核后再发布）	Create a summary wiki draft after saving (needs an answer model; published only after human review)
长资料将分段整理，多次模型调用计入企业预算；可在 Wiki 查看进度或取消。	Long documents are summarised in parts. Each model call counts toward the company budget; follow progress or cancel in the wiki.
概念、关系与外部接入	Concepts, relations and external sources
PDF全部页面强制OCR（最多10页，适合混合扫描件）	Force OCR on every PDF page (up to 10 pages, for mixed scans)
授权部门成员	Members of permitted departments
Private Key 无法使用：请粘贴下载的 .key 文件的全部内容	The private key cannot be used: paste the whole content of the downloaded .key file
LINE WORKS 拒绝了应用凭据：	LINE WORKS rejected the app credentials: 
LINE WORKS 返回错误：	LINE WORKS returned an error: 
请在“插件”页面填写 LINE WORKS 的应用和机器人信息	Enter the LINE WORKS app and bot details on the Plugins page
需要聊天软件回调地址：请先设置 ZHIZHU_HOOK_ORIGIN	A callback address for chat apps is required. Set ZHIZHU_HOOK_ORIGIN first
；最近一条消息 	; latest message 
请先填写 LINE WORKS 的应用和机器人信息	Enter the LINE WORKS app and bot details first
凭据有效。Bot 的 Callback URL 填 	The credentials are valid. Bot callback URL: 
凭据有效，但还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），LINE WORKS 无法把消息送到知筑	The credentials are valid, but without a callback address for chat apps (ZHIZHU_HOOK_ORIGIN) LINE WORKS cannot deliver messages to 知筑
Chatwork 返回错误：	Chatwork returned an error: 
对方还不是机器人账号的联系人	This person is not yet a contact of the bot account
请在“插件”页面填写 API Token 和 Webhook 令牌	Enter the API token and webhook token on the Plugins page
请先填写 API Token 和 Webhook 令牌	Enter the API token and webhook token first
API Token 无效：	Invalid API token: 
机器人账号：	Bot account: 
Webhook URL 填 	Webhook URL: 
还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），Chatwork 无法把消息送到知筑	Without a callback address for chat apps (ZHIZHU_HOOK_ORIGIN) Chatwork cannot deliver messages to 知筑
Slack 返回错误：	Slack returned an error: 
请在“插件”页面填写 App-Level Token 和 Bot Token	Enter the app-level token and bot token on the Plugins page
Slack 没有返回私信频道	Slack did not return a direct-message channel
请先填写 App-Level Token 和 Bot Token	Enter the app-level token and bot token first
Bot Token 无效：	Invalid bot token: 
已连接 Slack：	Connected to Slack: 
10 秒内没有连上 Slack：	Could not connect to Slack within 10 seconds: 
Teams 返回错误：	Teams returned an error: 
Teams 服务地址无效	Invalid Teams service address
工作流 Webhook 地址无效	Invalid Workflows webhook address
Teams 工作流返回错误：	The Teams workflow returned an error: 
请在“插件”页面填写 App ID、客户端密码和租户 ID	Enter the app ID, client secret and tenant ID on the Plugins page
消息终结点：	Messaging endpoint: 
对方还没有和机器人说过话	This person has not talked to the bot yet
请先填写 App ID、客户端密码和租户 ID	Enter the app ID, client secret and tenant ID first
Azure 拒绝了应用凭据：	Azure rejected the app credentials: 
凭据有效。Azure Bot 的消息终结点填 	The credentials are valid. Azure Bot messaging endpoint: 
凭据有效，但还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），Teams 无法把消息送到知筑	The credentials are valid, but without a callback address for chat apps (ZHIZHU_HOOK_ORIGIN) Teams cannot deliver messages to 知筑
Google Chat 返回错误：	Google Chat returned an error: 
Google Chat 的聊天室无效	Invalid Google Chat space
Google Chat 的 Webhook 地址无效	Invalid Google Chat webhook address
Google Chat 的 Webhook 返回错误：	The Google Chat webhook returned an error: 
请在“插件”页面填写项目编号和服务账号密钥	Enter the project number and service account key on the Plugins page
服务账号密钥不是有效的 JSON：请把下载的密钥文件内容整个粘贴进来	The service account key is not valid JSON. Paste the whole downloaded key file
HTTP 端点网址：	HTTP endpoint URL: 
请先填写项目编号	Enter the project number first
Google 拒绝了服务账号：	Google rejected the service account: 
服务账号有效。Chat 应用的 HTTP 端点网址填 	The service account is valid. Chat app HTTP endpoint URL: 
，身份验证受众选“项目编号”	; set the authentication audience to “Project number”
服务账号有效，但还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），Google Chat 无法把消息送到知筑	The service account is valid, but without a callback address for chat apps (ZHIZHU_HOOK_ORIGIN) Google Chat cannot deliver messages to 知筑
freee 拒绝了授权：	freee refused the authorization: 
freee 插件还没有填写 Client ID 和 Secret	The freee plugin has no client ID and secret yet
freee 还没有授权：请在“插件”页面点“测试连接”，按提示粘贴授权码	freee is not authorized yet: press Test connection on the Plugins page and paste the authorization code as shown
freee 返回错误：	freee returned an error: 
日期格式应为 YYYY-MM-DD	Dates must be YYYY-MM-DD
还没有授权。请打开下面的网址，选择事业所并同意，把显示的授权码粘贴到“授权码”里保存，再点一次测试连接：	Not authorized yet. Open the address below, choose the company and approve, paste the code shown into the authorization code field, save, and test again: 
已连接 freee：	Connected to freee: 
。如需重新授权，请打开：	. To authorize again, open: 
マネーフォワード插件还没有填写 API 密钥	The Money Forward plugin has no API key yet
マネーフォワード拒绝了 API 密钥：	Money Forward rejected the API key: 
请在“插件”页面填写事业者代码	Enter the office code on the Plugins page
マネーフォワード返回错误：	Money Forward returned an error: 
日期范围应在 0–	The date range must be 0–
 天之间	 days
请先填写 API 密钥	Enter the API key first
API 密钥有效。请把要查询的事业者代码填进“事业者代码”：	The API key is valid. Enter the office code to read in the office code field: 
API 密钥有效，但看不到任何事业者	The API key is valid but sees no offices
这个 API 密钥看不到事业者 	This API key cannot see office 
。可选：	. Available: 
已连接マネーフォワード：	Connected to Money Forward: 
kintone 插件还没有填写地址和 API 令牌	The kintone plugin has no address and API token yet
kintone 返回错误：	kintone returned an error: 
这个 kintone 应用不在允许查询的列表里	This kintone app is not in the list of apps that may be read
查询语句里不要写 limit 或 offset，用 limit 参数	Do not put limit or offset in the query; use the limit parameter
请填写 https:// 开头的 kintone 地址	Enter a kintone address that starts with https://
请填写应用 ID 和 API 令牌	Enter the app IDs and API tokens
 无法访问：	 cannot be reached: 
已连接 kintone：	Connected to kintone: 
聊天软件回调地址须为 HTTPS origin；只有 /hooks/ 可以从这个地址访问	The chat-app address must be an HTTPS origin; only /hooks/ is reachable through it
演示用的模拟器模式：Bot Framework Emulator 的 Bot URL 填 	Demo emulator mode: Bot Framework Emulator bot URL: 
（App ID 和密码留空）	 (leave the app ID and password empty)
演示用的模拟器模式：在 Bot Framework Emulator 里打开 	Demo emulator mode: open this in the Bot Framework Emulator: 
，App ID 和密码留空	; leave the app ID and password empty
这次问题要用的量超过了单次上限，请到“管理助手”的工具调用页里继续。	This question needs more than the per-task usage ceiling. Continue on the tool page under Manage.
已允许这个助手使用云端模型	Cloud model allowed for this assistant
还没有设置企业邮箱服务器	The company mail server is not set up yet
邮箱服务器地址无效	The mail server address is invalid
邮箱服务器只允许 465（TLS）或 587（STARTTLS）端口	The mail server must use port 465 (TLS) or 587 (STARTTLS)
邮箱服务器端口无效	The mail server port is invalid
发件人地址无效	The sender address is invalid
最多 5 个 Webhook	At most 5 webhooks
Webhook 地址无效：	Invalid webhook URL: 
Webhook 地址必须是 https：	The webhook URL must use https: 
实施维护账号没有通知	Maintenance accounts have no notifications
这个推送地址不受支持（只接受浏览器的推送服务）	This push address is not supported (browser push services only)
推送订阅的密钥无效	The push subscription keys are invalid
每人最多 10 台设备接收推送	Push notices go to at most 10 devices per person
设置已被他人修改，请刷新后重试	Someone else changed the settings. Reload and try again
测试邮件发送失败：	The test email could not be sent: 
没有这个 Webhook	No such webhook
Webhook 没有收下测试消息，请看下面的发送记录	The webhook did not accept the test message; see the delivery log below
通知	Notifications
只有管理员和编辑者可以管理流程	Only administrators and editors can manage flows
数据同步	Data sync
只有管理员和编辑者可以管理数据同步	Only administrators and editors can manage data sync
两边不能是同一张表	The two sides cannot be the same table
请选择表 A	Choose table A
请选择表 B	Choose table B
请选择同步方向	Choose a direction
请选择对应的字段	Choose the fields to pair
请选择两边用来对上记录的关键字段	Choose the key field on both sides
有一对字段只选了一边	A pair has a field on one side only
间隔应为 1–1440 分钟	The interval must be 1–1440 minutes
有一边不支持删除记录，不能勾“删除也同步”	One side cannot delete records, so deletions cannot be carried over
同步规则不存在	This sync rule does not exist
规则已被别人改过，请刷新后再改	Someone else changed the rule; reload and try again
这条规则正在同步，请稍后再试	This rule is running; try again shortly
这张表的来源现在不可用	The source of this table is not available right now
同步没有完成	The sync did not finish
读不到这个来源的表	The tables of this source cannot be read
条件最多 10 个	At most 10 conditions
条件无效：要选字段和比较方式	Invalid condition: choose a field and a comparison
条件无效	Invalid condition
流程名称应为 1–60 个字	A flow name needs 1–60 characters
请选择触发方式	Choose a trigger
请选择一张数据表	Choose a data table
请选择是新增记录还是修改记录时运行	Choose whether it runs when a record is added or changed
请选择一个插件事件	Choose a plugin event
定时要填时间（HH:MM）并至少选一天	A schedule needs a time (HH:MM) and at least one day
时区无效	Invalid time zone
至少要有一个步骤	At least one step is needed
步骤应为 1–20 个	1–20 steps
步骤类型无效	Invalid step type
只有“数据表记录”触发的流程才能修改触发的记录；其他情况请选“新增一条记录”	Only a flow started by a data-table record can change that record; otherwise choose “Add a new record”
字段不存在	The field does not exist
不能由流程填写	 cannot be filled in by a flow
至少要填一个字段	Fill in at least one field
请填写审批的标题	Enter a title for the approval
请填写通知的标题	Enter a title for the notice
请选择一个已发布、开启了工具调用的助手	Choose a published assistant with tool use on
请填写要问助手的问题	Enter the question for the assistant
流程数量已达上限（50 个）	The limit of 50 flows is reached
没有这个流程	No such flow
流程已被他人修改，请刷新后重试	Someone else changed the flow. Reload and try again
请选一条记录来运行	Choose a record to run it with
正在运行的流程太多，请稍后再试	Too many flows are running; try again shortly
流程	Flows
常用服务一键填写	Fill in a common service
DeepSeek（云端）	DeepSeek (cloud)
本机 Ollama	Ollama on this computer
OpenAI（云端）	OpenAI (cloud)
本机 Ollama · qwen3-embedding:0.6b	Ollama on this computer · qwen3-embedding:0.6b
已填好，填上密钥后保存	Filled in. Enter the API key, then save
已填好，确认后保存	Filled in. Check it, then save
已填入模型名称，保存后生效	Model name filled in. It takes effect when you save
可用模型（点一下填入）：	Available models (click to fill in): 
连不上 	Cannot reach 
：那里没有模型服务在运行	: no model service is running there
（本机 Ollama 请先启动 Ollama）	 (start Ollama on this computer first)
，或者端口填错了	, or the port is wrong
连接被中断：请检查地址是 http 还是 https，以及公司网络或代理是否拦截	The connection was cut: check whether the address is http or https, and whether the company network or a proxy blocks it
对方的 HTTPS 证书无法验证，请检查服务地址	The service's HTTPS certificate cannot be verified; check the address
，找不到这个地址或模型：请检查模型名称（可先点“测试连接并列出模型”）	: address or model not found. Check the model name (use “Test and list models” first)
，找不到这个地址：请检查服务地址（很多服务需要以 /v1 结尾）、接口协议和模型名称	: address not found. Check the service address (many end in /v1), the protocol and the model name
请选择一种模型服务	Choose a model service
请填写模型名称	Enter the model name
请填写 API 密钥	Enter the API key
API 密钥太长	The API key is too long
请选择插件	Choose plugins
没有这个插件：	No such plugin: 
示例数据已经放进去了；要重新放，先清除	The sample data is already in; clear it first to put it in again
已经有一张叫“	There is already a table named “
”的表；请改名或删除后再放示例数据	”; rename or delete it before adding the sample data
还没有连接模型：请先在“三步开始”里连接模型	No model is connected yet: connect one in “Start in 3 steps” first
模型没有给出可用的草稿，请换个说法再试	The model did not return a usable draft; try saying it another way
这句话里没有能做成数据表或流程的内容，请说得具体一点，例如“建一张订单表，交期前 3 天提醒”	Nothing in this sentence can become a table or a flow. Be more specific, e.g. “an orders table with a reminder 3 days before the due date”
没有草稿	There is no draft
连接方式与高级设置（一般不用改）	Connection type and advanced settings (usually left as they are)
云端	Cloud
本机 / 内网	Local / intranet
未启用：现在用关键词检索。资料多了再开，可提高找资料的准确度。	Off: keyword search is used now. Turn it on when there are many documents to find them more accurately.
”只能读，不能往里写：请把方向改成从它同步到另一张表	" is read-only and cannot be written: change the direction so it syncs from this table to the other
”里不存在	" does not have it
对应的字段须为 1–	Pair 1–
对（第一对是用来对上记录的关键字段）	fields (the first pair is the key that matches records)
同一个字段只能对应一次：	A field can be paired only once: 
”是算出来的或关联、附件字段，不能被写入	" is a computed, link or attachment field and cannot be written
条记录，不能同步	records; it cannot be synced
表超过 	The table has more than 
规则内容无效	The rule is not valid
同步规则数量已达上限（	The number of sync rules has reached the limit (
没有写成	not written
没有这张表	No such table
这张表只能读	This table is read-only
“登记号”不能为空	"登记号" (entry number) is required
“物料编码或条码”不能为空	"Item code or barcode" is required
没有仓库“	No warehouse "
”：请用 ERP 页面“工厂和仓库”里的仓库编码	": use a warehouse code listed under "Factories and warehouses" on the ERP page
请填写仓库（ERP 页面“工厂和仓库”里的仓库编码）	Enter the warehouse (a warehouse code listed under "Factories and warehouses" on the ERP page)
ERP 插件未启用	The ERP plugin is not turned on
没有这笔出入库	No such movement
这笔已经写进 ERP（或正在写），不能再改：请另登记一笔反方向的冲销	Already written to the ERP (or being written) and cannot be changed: record a reversing movement instead
进销存插件未启用	The inventory plugin is not turned on
记过的出入库不能改：请另登记一笔调整	A booked movement cannot be changed: record an adjustment instead
记账插件未启用	The books plugin is not turned on
Teable 没有返回新增的记录	Teable did not return the added record
这张 Teable 表超过	This Teable table has more than
被标成“有误”“不全”“过期”的问题，可以写上正确答案里必须有的词，加入这个助手的验收题：以后每次发布前都会考它，同样的错不会悄悄再出现。	A question marked wrong, incomplete or outdated can become an acceptance test for its assistant: type the words a right answer must contain. It is asked before every publish, so the same mistake cannot quietly come back.
已是验收题	Already a test
加入验收题	Add as a test
正确答案里必须有的词	Words a right answer must contain
例如 6500；几个都可以时用 | 分开	e.g. 6500; separate alternatives with |
加入“工具调用验收”。	Goes into the tool-use acceptance tests. 
加入“回归测试”。	Goes into the regression tests. 
加入后要重新验收，通过后才能发布。	Run the acceptance again; publish once it passes.
已加入验收题：去助手的验收页重新验收后再发布	Added as a test: run the acceptance again on the assistant before publishing
实施维护账号不能登记单据	Maintenance accounts cannot record documents
待确认的登记太多了（200 条），请先处理一些	Too many entries are waiting (200); handle some first
没有从图片里认出文字：请拍清楚一些、整张单据入镜，或直接粘贴文字	No text was read from the photo: take a clearer photo of the whole document, or paste the text
这是送货单，但进销存没有启用	This is a delivery note, but Stock and orders is not enabled
这是收据或发票，但记账没有启用	This is a receipt or invoice, but Bookkeeping is not enabled
日期须为 YYYY-MM-DD	Dates must be YYYY-MM-DD
金额须为大于 0 的数字	The amount must be a number above 0
类型无效	Invalid type
送货单最多 50 行	A delivery note has at most 50 lines
数量须为大于 0 的数字	The quantity must be a number above 0
方向无效	Invalid direction
没有这条登记	No such entry
这条登记已经处理过了	This entry was already handled
内容已变化，请刷新后重试	The content has changed. Reload and try again
送货单里没有认出物料，请先补上	No items were read from the delivery note; add them first
请上传 PNG 或 JPEG 照片	Upload a PNG or JPEG photo
照片不能超过 8 MB	The photo may not exceed 8 MB
以前每个问题花的时间请填 0.5–480 分钟	Enter 0.5–480 minutes per question
验收类型无效	Invalid acceptance type
这个助手还没有跑完的验收：请先运行一次验收，再记为上线前的基线	This assistant has no finished acceptance run: run acceptance once, then keep it as the baseline
没有这条基线	No such baseline
文件里需要“问题”和“必须包含”两列	The file needs “question” and “expected” columns
请上传 CSV 或 Excel（.xlsx）文件	Upload a CSV or Excel (.xlsx) file
文件不能超过 1 MB	The file may not exceed 1 MB
资料不能取代它自己	A document cannot replace itself
请选择取代它的新资料	Choose the newer document that replaces it
新资料本身已被取代，请选择现行的资料	That document was itself replaced; choose a current one
这份资料已经被取代了	This document was already replaced
这份资料没有被取代	This document was not replaced
对象类型只能是 物料、订单、客户、供应商、设备	The object type must be item, order, customer, supplier or equipment
只有客户、供应商、设备可以指定数据表	Only customers, suppliers and equipment can come from a data table
请选择这张表里用来识别对象的文字字段	Choose the text field in this table that names each object
只有企业管理员可以设定业务对象的来源	Only the company administrator can set where business objects come from
只有管理员和编辑者可以挂资料	Only administrators and editors can attach documents
这份资料没有挂在这个对象上	This document is not attached to this object
实施维护账号不能查看业务对象	Maintenance accounts cannot look up business objects
进销存没有启用，查不到物料	Stock is not enabled, so items cannot be looked up
进销存没有启用，查不到订单	Stock is not enabled, so orders cannot be looked up
只有企业管理员可以灰度发布	Only the company administrator can start a trial release
这个助手已经在灰度中，请先结束或全员使用	This assistant is already in a trial; end it or release it to everyone first
还没有更早的发布版本可以留给其他人：第一次发布不能灰度	There is no earlier version for everyone else: a first release cannot be a trial
请选择 1–50 个先试用的人	Choose 1–50 people to try it first
试用的人必须是企业成员	Trial users must be members of the company
这个助手没有在灰度中	This assistant is not in a trial
灰度开始后又发布或回滚过，这次灰度已失效	A release or rollback since the trial began has ended this trial
只有管理员和编辑者可以查看调用追踪	Only administrators and editors can see traces
没有这条调用记录	No such trace
没有这条回答记录	No such answer
这个助手没有已发布、开启了工具调用的版本，不能用在流程里	This assistant has no published version with tool use, so it cannot be used in a flow
这次回答没有调用任何工具，存成流程没有意义	This answer called no tools, so there is nothing to keep as a flow
不能审批自己提交的申请，请由路线上的审批人处理	You cannot approve your own request; the approvers on the route will handle it
你已经在这份申请上盖过章了	You have already stamped this request
该申请已经走完审批路线	This request has completed its route
该申请刚被别人处理过，请刷新后再看	Someone has just handled this request; please reload
”审批，你不在这一阶段	" is waiting; you are not in this stage
现在轮到“	Stage "
同一个人不能出现在两个阶段里	The same person cannot be in two stages
按金额跳过阶段时，要指定用哪个参数作为金额	To skip stages by amount, choose the argument giving the amount
稟議路线要有 1 到 6 个阶段	A route needs 1 to 6 stages
这个工具没有参数“	This tool has no argument "
表名	Table name
JSON 对象：字段名到内容	JSON object: field name to value
记录编号	Record number
JSON 对象：要改的字段名到新内容	JSON object: field name to new value
物料编码	Item code
采购数量	Quantity to buy
申请原因	Reason for the request
收入或支出	Income or expense
金额	Amount
是否已收付	Already paid or received
账户名称	Account name
对方	Counterparty
日期 YYYY-MM-DD	Date YYYY-MM-DD
到期日 YYYY-MM-DD	Due date YYYY-MM-DD
备注	Note
收付日期 YYYY-MM-DD	Payment date YYYY-MM-DD
字段名到内容的 JSON 对象	JSON object of field names to values
记录 id	Record id
商品编码	Product code
入库或出库	In or out
数量	Quantity
原因	Reason
订单类型	Order type
供应商或客户	Supplier or customer
JSON 数组：商品编码、数量、单价	JSON list: product code, quantity, unit price
ERP 物料编码	ERP item code
调出仓库编码	Source warehouse code
调入仓库编码	Destination warehouse code
这台服务器没有开启扩展包	Packs are not switched on for this server
装入和卸下扩展包影响这台服务器上的所有企业，只有安装时建立的第一家企业的管理员可以操作	Plugging packs in and out affects every company on this server; only an administrator of the first company set up here may do it
扩展包不存在	No such pack
扩展包的文件夹已经不在了	The pack's folder is gone
扩展包已经装入	The pack is already plugged in
扩展包的文件和页面上显示的不一样了，请重新扫描后再确认	The pack's files are no longer the ones shown. Scan again, then confirm
请输入扩展包名称以确认	Type the pack name to confirm
扩展包已放进文件夹，还没有装入	The pack is in the folder and not plugged in yet
扩展包文件在装入后发生变化，需要重新确认后装入	The pack's files changed after it was plugged in; confirm them again to plug it in
扩展包不能装入：	The pack cannot be plugged in: 
扩展包无法装入：	The pack cannot be plugged in: 
文件在装入过程中发生变化，请重新扫描	The files changed while being plugged in. Scan again
接口名已被占用：	The API name is already taken: 
存在同名插件，已忽略后出现的目录	A plugin of the same name exists; the later folder was ignored
插件名称为系统保留	This plugin name is reserved
企业不允许把这个插件的数据发给云端模型	The company does not allow this plugin's data to go to a cloud model
这台服务器没有开启页面上传扩展包	Uploading packs from the page is switched off on this server
请选择扩展包的压缩包（.zip）	Choose the pack archive (.zip)
另一个扩展包正在上传，请稍后再试	Another pack is being uploaded; try again in a moment
已经有同名的插件，扩展包不能用这个名称	A plugin of this name already exists; a pack cannot use it
压缩包里有不允许的文件路径	The archive holds a file path that is not allowed
服务器上同名的扩展包文件夹是一个链接，不能从页面替换	The pack folder of this name on the server is a link and cannot be replaced from the page
扩展包正在运行，请先卸下再删除它的文件	The pack is running: take it out before deleting its files
扩展包解开后的体积超过上限	The pack is larger than allowed once unpacked
压缩包已损坏，无法读取	The archive is damaged and cannot be read
压缩包超过 8 MB	The archive is larger than 8 MB
压缩包里不能有符号链接	The archive must not hold symbolic links
扩展包的文件数量超过上限	The pack has more files than allowed
压缩包是空的	The archive is empty
压缩包里没有找到 plugin.json：请压缩扩展包的那一个文件夹	No plugin.json found in the archive: compress the one folder of the pack
压缩包里有重名的文件	The archive holds two files of the same name
公司模板无效：	The company template is not valid: 
类别无效	The category is not valid
提前几天提醒须为 1–365 的整数，最多 5 个	Notice days must be whole numbers from 1 to 365, at most five
到期日须为 YYYY-MM-DD	The end date must be YYYY-MM-DD
上次核对日期须为 YYYY-MM-DD	The last-checked date must be YYYY-MM-DD
上次核对日期不能晚于今天	The last-checked date cannot be later than today
更新间隔须为 1–3650 天	The update interval must be 1 to 3650 days
预算提醒比例须为 0–99（0 表示不提醒）	The budget notice share must be 0 to 99 (0 means none)
余额提醒线须为不小于 0 的数字	The balance line must be a number, 0 or more
登记的项目已达上限	The limit of listed items has been reached
项目不存在	The item does not exist
项目已变化，请刷新	The item has changed; refresh
请填写新的到期日，须晚于原来的到期日	Enter the new end date; it must be later than the old one
余额提醒比例须为 0–99（0 表示不提醒）	The balance notice share must be 0 to 99 (0 means none)
这台服务器没有开启资料文件夹同步	Document folder sync is switched off on this server
文件夹名应为 1–60 个字，最多 5 层，不能含 : * ? " < > | 等字符，也不能以点开头或以点、空格结尾	A folder name has 1–60 characters and at most 5 levels, without : * ? " < > | and the like, not starting with a dot and not ending in a dot or space
这个位置不存在，或这家企业不能使用	This place does not exist or is not available to this company
没有找到这个文件夹，请确认它在服务器上存在	Folder not found; check that it exists on the server
这个文件夹不在允许的位置里面（不跟随快捷方式和链接）	This folder is not inside the allowed place (shortcuts and links are not followed)
不能同步知筑自己的数据目录	知筑’s own data directory cannot be synced
这个文件夹，或它的上级、下级文件夹，已经在同步了	This folder, or one above or below it, is already synced
名称应为 1–40 个字，同一个助手里不能重复	A name has 1–40 characters and is used once per assistant
检查间隔只能是 5、15、60、360 或 1440 分钟	The interval is 5, 15, 60, 360 or 1440 minutes
文件夹设置的选项无效	Invalid folder setting
一个助手最多同步 10 个文件夹	An assistant syncs up to 10 folders
一家企业最多同步 30 个文件夹	A company syncs up to 30 folders
文件夹设置已变化，请刷新	The folder’s settings have changed; refresh
没有这个同步文件夹	No such synced folder
这个文件夹正在同步，请等它完成	This folder is being synced; wait until it has finished
没有这个文件的同步记录	No sync record for this file
这个文件现在不能这样处理，请刷新后再看	This file cannot be handled that way now; refresh and look again
文字编码读不出来：请在这个文件夹的“设置”里选这类文本文件用的编码，或把文件另存为 UTF-8	The text encoding could not be read: choose the encoding of such text files in this folder’s Settings, or save the file as UTF-8
文件读取失败，可能正在保存或已损坏	The file could not be read; it may be being saved, or damaged
这份文件要做文字识别（扫描件或图片），请在资料页导入并核对识别结果	This file needs text recognition (a scan or a picture); import it on the documents page and check the result
资料文件夹同步	Document folder sync
OCR仅支持有效PNG/JPEG图片	Text recognition only reads valid PNG or JPEG pictures
OCR图片最多1600万像素，请缩小或拆分	Pictures for text recognition have at most 16 million pixels; shrink or split the picture
扫描PDF一次最多10页，请拆分文件	A scanned PDF has at most 10 pages; split the file
扫描PDF页面尺寸异常	The scanned PDF has an unusual page size
解析失败，文件可能损坏、加密或过于复杂	Reading failed; the file may be damaged, encrypted or too complex
确认发送	Send
不发送	Do not send
隐私盾：这次要发给云端模型的内容需要你确认	Privacy shield: what is about to go to the cloud model needs your confirmation
隐私盾：内容里有“核心”级保密词条，隐私盾不允许发给云端模型	Privacy shield: the content holds a core term, which may not go to a cloud model
隐私盾：这是无人值守的任务（定时任务等），内容需要人确认后才能发给云端模型，已阻止	Privacy shield: this task runs unattended (a scheduled task or similar); its content needs a person's confirmation before it may go to the cloud model, so it was not sent
隐私盾：这次要发给云端模型的内容需要人确认，无人值守时不能发送	Privacy shield: this content needs a person's confirmation and cannot be sent while nobody is present
这次确认已经过期（隐私盾最多等 10 分钟），请重新提问	This confirmation has expired (the privacy shield waits at most 10 minutes); please ask again
隐私盾已关闭，请重新提问	The privacy shield was turned off; please ask again
隐私盾：这次要发给云端模型的内容需要人确认。请把提问方式换成“查数据（工具）”再问一次，在那里点“确认发送”	Privacy shield: this content needs a person's confirmation before it goes to the cloud model. Switch the way of asking to “Query data (tools)”, ask again and choose “Send” there
隐私盾设置无效	The privacy shield settings are not valid
访客只能查看和提问，不能修改数据和设置	Visitors can look and ask questions, but cannot change data or settings
体验入口没有开放	The demo entrance is not open
今天的提问次数用完了，明天可以继续	You have used today's questions; you can continue tomorrow
体验入口今天的提问次数用完了，明天可以继续	The demo has used today's questions; please come back tomorrow
今天的体验人数已满，请明天再来	The demo is full for today; please come back tomorrow
每天的提问次数须为整数：全部访客 1 到 1000，每位访客 1 到 100	Questions a day must be whole numbers: 1 to 1000 for all visitors, 1 to 100 for each
请先确认：开放后，不登录的人也能看到这个企业的内容	Please confirm first: once open, people without an account can see this company's content
这台服务器上已有另一个企业开放了体验入口，同时只能开放一个	Another company on this server already has its entrance open; only one can be open at a time
`.trim().split('\n').filter(line=>line.trim()).map(line=>line.split('\t')));
