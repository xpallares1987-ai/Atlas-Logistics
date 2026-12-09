interface BpmnContextPad {
  registerProvider: (provider: CustomContextPad) => void;
}

interface BpmnCreateService {
  start: (event: Event, shape: unknown, source?: unknown) => void;
}

interface BpmnElementFactory {
  createShape: (attrs: Record<string, unknown>) => unknown;
}

type TranslateFn = (template: string) => string;

interface BpmnElement {
  type?: string;
}

export default class CustomContextPad {
  static $inject: string[];
  _contextPad: BpmnContextPad;
  _create: BpmnCreateService;
  _elementFactory: BpmnElementFactory;
  _translate: TranslateFn;

  constructor(
    contextPad: BpmnContextPad,
    create: BpmnCreateService,
    elementFactory: BpmnElementFactory,
    translate: TranslateFn,
  ) {
    this._contextPad = contextPad;
    this._create = create;
    this._elementFactory = elementFactory;
    this._translate = translate;

    contextPad.registerProvider(this);
  }

  getContextPadEntries(element: BpmnElement) {
    const { _create, _elementFactory, _translate } = this;

    function appendAction(
      type: string,
      className: string,
      title: string,
      options?: Record<string, unknown>,
    ) {
      function appendListener(event: Event, targetElement: BpmnElement) {
        const shape = _elementFactory.createShape({ type, ...options });
        _create.start(event, shape, targetElement);
      }

      return {
        group: "model",
        className,
        title: _translate(title),
        action: {
          dragstart: appendListener,
          click: appendListener,
        },
      };
    }

    if (
      element.type === "bpmn:UserTask" ||
      element.type === "bpmn:Task" ||
      element.type === "bpmn:StartEvent"
    ) {
      return {
        "append.customs-task": appendAction(
          "bpmn:Task",
          "bpmn-icon-customs",
          "Añadir Tarea de Aduanas",
          { businessObject: { name: "Despacho Aduanas" } },
        ),
        "append.warehouse-task": appendAction(
          "bpmn:Task",
          "bpmn-icon-warehouse",
          "Añadir Tarea de Almacén",
          { businessObject: { name: "Recepción Almacén" } },
        ),
      };
    }

    return {};
  }
}

CustomContextPad.$inject = [
  "contextPad",
  "create",
  "elementFactory",
  "translate",
];
