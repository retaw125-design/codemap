; 추출 규칙. 서버(py-tree-sitter)와 브라우저(web-tree-sitter)가 이 파일 하나를 함께 읽는다.
; 캡처 이름이 곧 계약이다. 이름을 바꾸면 양쪽 extract와 shared/fixtures를 함께 고친다.

; 정의
(class_definition name: (identifier) @def.name) @def.class
(function_definition name: (identifier) @def.name) @def.function

; 상속과 DB 테이블 표시
(class_definition superclasses: (argument_list [(identifier) (attribute)] @base.name)) @base.class
(class_definition superclasses: (argument_list (subscript value: [(identifier) (attribute)] @base.name))) @base.class
(class_definition
  superclasses: (argument_list (keyword_argument name: (identifier) @_table value: (true)))
  (#eq? @_table "table")) @table.class
(class_definition
  body: (block (expression_statement (assignment left: (identifier) @_table)))
  (#any-of? @_table "__tablename__" "__table__")) @table.class

; 데코레이터
(decorated_definition
  (decorator [(identifier) (attribute)] @decorator.name)
  definition: (_) @decorator.target)
(decorated_definition
  (decorator (call function: [(identifier) (attribute)] @decorator.name))
  definition: (_) @decorator.target)

; import
(import_statement name: (dotted_name) @import.module)
(import_statement
  name: (aliased_import name: (dotted_name) @import.module alias: (identifier) @import.alias))
(import_from_statement module_name: (_) @import.from name: (dotted_name) @import.name)
(import_from_statement
  module_name: (_) @import.from
  name: (aliased_import name: (dotted_name) @import.name alias: (identifier) @import.alias))
(import_from_statement module_name: (_) @import.from (wildcard_import) @import.wildcard)

; 호출
(call function: [(identifier) (attribute)] @call.callee)

; 함수를 인자로 넘기는 호출 (FastAPI Depends, 백그라운드 작업 등): 넘긴 함수도 호출로 본다
(call
  function: (identifier) @_passes
  arguments: (argument_list . [(identifier) (attribute)] @call.callee)
  (#any-of? @_passes "Depends" "Security" "partial" "run_in_threadpool"))
(call
  function: (attribute attribute: (identifier) @_passes)
  arguments: (argument_list . [(identifier) (attribute)] @call.callee)
  (#any-of? @_passes "Depends" "Security" "partial" "add_task" "to_thread"))

; 변수의 타입 (메서드 호출을 클래스와 잇기 위해)
(assignment
  left: [(identifier) (attribute)] @var.name
  right: (call function: [(identifier) (attribute)] @var.type))
(assignment
  left: [(identifier) (attribute)] @var.name
  right: (identifier) @var.alias)
(assignment
  left: [(identifier) (attribute)] @var.name
  type: (type [(identifier) (attribute)] @var.type))
(typed_parameter . (identifier) @var.name type: (type [(identifier) (attribute)] @var.type))
(typed_parameter . (identifier) @var.name type: (type (string (string_content) @var.type)))
(typed_parameter . (identifier) @var.name
  type: (type (binary_operator left: [(identifier) (attribute)] @var.type)))
(typed_parameter . (identifier) @var.name
  type: (type (generic_type (identifier) @_wrap
    (type_parameter . (type [(identifier) (attribute)] @var.type))))
  (#any-of? @_wrap "Annotated" "Optional"))
(typed_default_parameter name: (identifier) @var.name
  type: (type [(identifier) (attribute)] @var.type))
(typed_default_parameter name: (identifier) @var.name
  type: (type (string (string_content) @var.type)))
(typed_default_parameter name: (identifier) @var.name
  type: (type (binary_operator left: [(identifier) (attribute)] @var.type)))
(typed_default_parameter name: (identifier) @var.name
  type: (type (generic_type (identifier) @_wrap
    (type_parameter . (type [(identifier) (attribute)] @var.type))))
  (#any-of? @_wrap "Annotated" "Optional"))
